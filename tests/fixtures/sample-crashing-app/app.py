"""Crashes on start-up: the pipeline must report FAILED with these logs."""
import sys

print("starting sample-crashing-app", flush=True)
print("FATAL: DATABASE_URL is not set", file=sys.stderr, flush=True)
sys.exit(3)
