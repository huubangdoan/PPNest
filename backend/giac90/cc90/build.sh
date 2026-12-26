#!/bin/sh
# Build both programs next to the scripts: bin1 (Sparrow start), bin6 (cluster search). Needs Rust and AVX2.
set -e; cd "$(dirname "$0")"
(cd cutplan && cargo build --release --locked)
(cd travel && RUSTFLAGS="-C target-cpu=x86-64-v3" cargo build --release --locked)
cp cutplan/target/release/cutplan bin1; cp travel/target/release/travel bin6
mkdir -p nfp race; for f in ../data/*.json; do ./bin6 "$f" prepare "nfp/$(basename "$f" .json)"; done
