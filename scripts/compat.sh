#!/bin/sh
set -e
minimum=$(sed -nE 's/.*"paseo": *">=([0-9.]+)".*/\1/p' paseo-plugin.json)
workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT
git archive HEAD | tar -x -C "$workdir"
cp -R client server shared index.client.tsx index.server.ts tsconfig.json "$workdir"/
cd "$workdir"
npm install --silent --no-audit --no-fund "@getpaseo/plugin@$minimum" @tanstack/react-query@^5 @types/react@~19.2.0 react@19.1.0 react-native@0.81.5 typescript@^5.9.3 zod@^4 >/dev/null
npx tsc --noEmit
echo "Typechecks against @getpaseo/plugin $minimum"
