#!/bin/sh
# Can Rust 1.100 tro len. Lan dau cargo tai thu vien tu crates.io.
cd "$(dirname "$0")" && cargo build --release --locked && mkdir -p bin && cp target/release/cutplan* bin/ 2>/dev/null; ls bin
