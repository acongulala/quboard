#!/bin/sh
# Typecheck and run all tests against a throwaway Postgres.
cd "$(dirname "$0")/.." || exit 1
N=qms-test-$$
docker network create $N >/dev/null
trap 'docker stop $N-db >/dev/null 2>&1; docker network rm $N >/dev/null' EXIT
docker run -d --rm --name $N-db --network $N --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=t postgres:16-alpine >/dev/null
run() { docker run --rm --network $N -e NO_UPDATE_NOTIFIER=1 -e TEST_DATABASE_URL=postgres://postgres:t@$N-db/postgres -v "$PWD":/app -w /app node:22-alpine "$@"; }
run node_modules/.bin/tsc --noEmit & T=$!
i=0; until docker exec $N-db pg_isready -q -h 127.0.0.1 -U postgres; do i=$((i+1)); [ $i -gt 60 ] && exit 1; sleep 0.5; done
run node --test --test-reporter=spec 'test/*.test.ts'; R=$?
wait $T || { echo "typecheck failed"; exit 1; }
exit $R
