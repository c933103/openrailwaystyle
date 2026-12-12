set -eu
for entry in nltopo_500T:531220,6578360,554260,6601400 nltopo_uuem_50T:541460,6588600,544020,6591160 nltopo_500T:534500,6000000,557540,6023040; do
 n=${entry%%:*}; b=${entry#*:}; dest="$n-${b%%,*}"
 curl --max-time 18 --retry 0 -sS -D "$dest.headers" -o "$dest.png" --get 'https://kaart.maaamet.ee/wms/ajalooline' --data-urlencode SERVICE=WMS --data-urlencode VERSION=1.1.1 --data-urlencode REQUEST=GetMap --data-urlencode LAYERS="$n" --data-urlencode STYLES= --data-urlencode SRS=EPSG:3301 --data-urlencode BBOX="$b" --data-urlencode WIDTH=256 --data-urlencode HEIGHT=256 --data-urlencode FORMAT=image/png --data-urlencode TRANSPARENT=TRUE
done
