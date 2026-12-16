#!/usr/bin/env bash
# Завантажує 5-хвилинні свічки BTCUSDT з data.binance.vision у ./data
# Використання: ./scripts/download-data.sh 2025-12 2026-11
set -euo pipefail
FROM=${1:-2025-12}; TO=${2:-2026-11}
mkdir -p data && cd data
ym=$FROM
while :; do
  f="BTCUSDT-5m-$ym.zip"
  curl -sfO "https://data.binance.vision/data/spot/monthly/klines/BTCUSDT/5m/$f" && unzip -oq "$f" && rm "$f" || echo "немає $ym"
  [[ "$ym" == "$TO" ]] && break
  y=${ym%-*}; m=$((10#${ym#*-} + 1)); [[ $m -gt 12 ]] && { m=1; y=$((y + 1)); }
  ym=$(printf "%d-%02d" "$y" "$m")
done
ls *.csv | wc -l
