#!/usr/bin/env bash
set -eu
bash "$(dirname "$0")/../_fixtures/tempo/build.sh" parallel
