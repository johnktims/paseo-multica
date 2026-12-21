#!/bin/sh
# Typechecks the plugin against each Paseo plugin SDK it supports, outside the repo: the minimum in
# paseo-plugin.json and the newest release checked (NEWEST below; raise it after checking a newer
# one). The project's own pin in package.json sits between them. Each SDK gets the zod its peer
# dependency names, since newer ones pin an exact zod and refuse any other.
# `sh scripts/compat.sh 0.23.0` checks only the versions given.
set -e
NEWEST=0.22.2
minimum=$(sed -nE 's/.*"paseo": *">=([0-9.]+)".*/\1/p' paseo-plugin.json)
versions=${*:-"$minimum $NEWEST"}
repo=$(pwd)
for version in $versions; do
  workdir=$(mktemp -d)
  trap 'rm -rf "$workdir"' EXIT
  (
    cd "$repo"
    git archive HEAD | tar -x -C "$workdir"
    cp -R client server shared index.client.tsx index.server.ts tsconfig.json "$workdir"/
  )
  zod=$(npm view "@getpaseo/plugin@$version" peerDependencies.zod)
  (
    cd "$workdir"
    npm install --silent --no-audit --no-fund "@getpaseo/plugin@$version" @tanstack/react-query@^5 @types/react@~19.2.0 react@19.1.0 react-native@0.81.5 typescript@^5.9.3 "zod@${zod:-^4}" >/dev/null
    npx tsc --noEmit
  )
  echo "Typechecks against @getpaseo/plugin $version (zod ${zod:-^4})"
  rm -rf "$workdir"
done
