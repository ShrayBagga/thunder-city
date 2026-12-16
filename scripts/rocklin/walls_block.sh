#!/bin/zsh
# One rebuilt block, start to finish: street photos → COLMAP → house walls → ground → game files (~40 min).
#   scripts/rocklin/walls_block.sh <name> <lat> <lon> [radius m=110] [max photos=230]
# FROM=walls redoes everything after the photo model, FROM=masks the photo model too (the photos are there). Hand decisions (walls_spots/<name>.json: places to leave alone,
# cars the finder missed or made up) come after a first look; re-run the last steps with them. The ground heights must
# cover the block (finedem.py).
set -o pipefail
cd "${0:A:h}/../.." || exit 1
N=$1; LAT=$2; LON=$3; R=${4:-110}; MAX=${5:-230}
P=scripts/rocklin/raw/mapillary/$N; PY=~/RocklinData/tools/geo/venv/bin/python
step() { date "+%H:%M STEP $1"; }
fail() { echo "FAILED $1"; exit 1; }
if [[ $FROM != walls ]]; then
if [[ $FROM != masks ]]; then
step photos; python3 scripts/rocklin/mapillary_fetch.py $P $LAT $LON $R $MAX | tail -2 || fail photos
cp scripts/rocklin/rigmask_marker_truck.png $P/
step labels; $PY scripts/rocklin/mapillary_labels.py $P | tail -1 || fail labels
step lidar; $PY scripts/rocklin/walls_lidar.py $N $LAT $LON $((R + 20)) | tail -1 || fail lidar
step roofs; $PY scripts/rocklin/walls_roofs.py $N | tail -1 || fail roofs
fi
step rigmasks; $PY scripts/rocklin/rig_masks.py $P | tail -2 || fail rigmasks
step views; PAIR_M=12 $PY scripts/rocklin/pano_to_colmap.py $P | tail -2 || fail views
( cd $P/colmap && rm -rf database.db sparse && mkdir -p sparse && {
  step features; colmap feature_extractor --database_path database.db --image_path images --ImageReader.mask_path masks \
    --ImageReader.camera_model PINHOLE --ImageReader.single_camera 1 --ImageReader.camera_params 640,640,640,480 \
    --FeatureExtraction.use_gpu 0 --SiftExtraction.max_num_features 8192 > features.log 2>&1 || fail features
  step matching; colmap matches_importer --database_path database.db --match_list_path pairs.txt --match_type pairs --FeatureMatching.use_gpu 0 > matching.log 2>&1 || fail matching
  step mapping; colmap mapper --database_path database.db --image_path images --output_path sparse --Mapper.ba_refine_focal_length 0 --Mapper.ba_refine_extra_params 0 > mapper.log 2>&1 || fail mapping
  rm -rf pieces && mkdir pieces; for m in sparse/*/; do mkdir -p pieces/${m:t}; colmap model_converter --input_path $m --output_path pieces/${m:t} --output_type TXT > /dev/null 2>&1 || fail converting; done
  rm -rf sparse
} ) || exit 1
fi
[[ -d $P/colmap/pieces ]] && { step merge; $PY scripts/rocklin/merge_models.py $N $P || fail merge; }
step walls; $PY scripts/rocklin/walls_build.py $N $P > ~/RocklinData/logs/$N.walls.log 2>&1 || fail walls; tail -1 ~/RocklinData/logs/$N.walls.log
step cars; $PY scripts/rocklin/walls_cars.py $N $P | tail -1 || fail cars
step ground; $PY scripts/rocklin/walls_ground.py $N $P 4 17 2>/dev/null | tail -1 || fail ground
step fences; $PY scripts/rocklin/walls_fences.py $N | tail -1 || fail fences
step sunlit; $PY scripts/rocklin/walls_sunlit.py $N || fail sunlit
step export; $PY scripts/rocklin/walls_export.py $N || fail export
rm -rf $P/colmap/images $P/colmap/masks $P/colmap/database.db   # 2.5 GB, remade from the photos if ever needed; FROM=walls only needs pieces or sparse/0
step DONE
