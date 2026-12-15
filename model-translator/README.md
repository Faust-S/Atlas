# Standalone model translator (0.7.13)

Use the public Atlas program with models stored wherever the owner authorizes.
No model or result needs to be committed to Atlas. Run in the trusted local
environment with Python and the exact Mesa pin in requirements.txt.

```sh
python -m pip install -r requirements.txt
python workflow_cli.py simulate examples/counter.json --parameters '{"delta":3}' --steps 3 --seed 17
python workflow_cli.py study examples/counter.json examples/study.json /path/to/new/private/archive
python workflow_cli.py replay-study /path/to/new/private/archive
```

A study has 1–24 explicit cases on one exact source, each with a unique ID,
all parameters, step horizon (1–128), and seed. Each report is limited to 128 KiB.
The archive saves exact source, exact request, full individual reports, and a
manifest binding source, case order, plan and report hashes. It never overwrites
an existing archive. Replaying checks the whole collection then reruns every
case using native Mesa. Neither matching hashes nor replay proves that the
scientific model is correct or constitutes owner acceptance. For a changed
model or program, create a new archive. Private source and output directories
must not be placed in a public checkout or public CI. No repository credentials
are required by the program.
