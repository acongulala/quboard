#!/bin/sh
# Hit every endpoint of a running API: status, time, size.
B=${1:-http://127.0.0.1:8080}
j() { curl -s -m 20 "$B$1" | jq -r "$2"; }
BL=$(j /v1/stats .status.indexed); TX=$(j '/v1/txs?limit=1' '.items[0].hash // empty'); FR=$(j '/v1/txs?limit=1' '.items[0].from // empty')
TK=$(j '/v1/tokens?limit=1' '.items[0].address // empty'); PL=$(j '/v1/qwap/pools?limit=1' '.items[0].address // empty')
F=$(mktemp); trap 'rm -f $F' EXIT
for u in /health /v1/stats "/v1/stats/history?interval=1h" "/v1/blocks?limit=5" /v1/blocks/$BL "/v1/txs?limit=100" "/v1/txs?block=$BL" "/v1/txs?address=$FR" /v1/txs/$TX \
  "/v1/tokens?limit=100" "/v1/tokens?search=usd" /v1/tokens/$TK /v1/tokens/$TK/holders /v1/tokens/$TK/transfers /v1/addresses/$FR "/v1/search?q=usdc" "/v1/search?q=$FR" "/v1/search?q=$TX" "/v1/search?q=$BL" /v1/addresses/$FR/transfers /v1/addresses/$FR/tokens \
  /v1/qwap/pools "/v1/qwap/pools?active=true" /v1/qwap/pools/$PL "/v1/qwap/pools/$PL/candles?interval=1h" /v1/qwap/pools/$PL/liquidity /v1/qwap/swaps "/v1/qwap/swaps?pool=$PL" "/v1/qwap/swaps?trader=$FR" /v1/qwap/history /v1/qwap/prices /v1/usage /docs/json / /vendor/uplot/uPlot.iife.min.js; do
  curl -s -m 20 -o /dev/null -w "%{http_code} %{time_total}s %{size_download}B " "$B$u" | tee -a $F; echo "$u" | tee -a $F
done
! grep -qv '^200 ' $F
