# Quantum circuit tool

Start with Node 22 or newer using `npm start`, then open http://127.0.0.1:3000. Run `npm test` for simulator and submission tests. No external packages are required.

## Authoring a practice

Each Learn session loads one config when its server starts. The default `config.json` enables the H and CX palette, step inspection, amplitudes and sampling. An alternate practice configuration is in `configs/opposites.json`. For local testing, start a separate instance with `PORT=3001 QUANTUM_CONFIG=configs/opposites.json npm start`.

Authors set the practice ID, config version, starting circuit, available gates, and visible tools. The pilot presets leave predictions to Cosmo. For other configurations with predictions enabled, `predictionAfter` sets the required gate prefix. Removing the prefix clears the saved answer. Set `features.liveResults` to false to hide the results pane. Cosmo supplies the task and acceptance criteria. The simulator handles two ideal qubits and the H, X, Z and CX gates. Wire q0 is on top. Basis labels read q1 q0.

The server saves each edit before acknowledging it. State is isolated by practice ID and config version within `QUANTUM_SESSION_DIR` (default `.session`). Use a separate session directory per learner and server instance. Existing pilot progress for the configured practice is restored automatically. Increment the config version for incompatible changes to a starter or gate palette.

## Learn base-task handoff

The local base-task layout is:

    practice-workspace/
      setup.sh                              inherited preview entry point
      main.sh                               inherited Submit entry point
      run.js                                inherited evidence reader
      .codesignal/
        run_solution.sh                     inherited Submit script
        quantum.config.json                 authored per practice
        setup.sh                            inherited launcher: downloads the pinned runtime release

Author one JSON file at `.codesignal/quantum.config.json` using the same format as `config.json` or `configs/opposites.json`. Include the practice ID and version, two qubits, starter gates, gate palette, feature switches and any prediction choices. Put the task, examples, solution and acceptance criteria in Cosmo.

The base task provides the scripts and prepares the runtime directory before invoking `./setup.sh`. For local testing, the runtime directory can be a copy of the app or a symlink to this checkout. Setup resolves the authored path relative to its own workspace and exports its absolute path as `QUANTUM_CONFIG` before starting the existing server. An explicit `QUANTUM_CONFIG` overrides the conventional location; relative overrides also resolve against the workspace. Missing, unreadable or invalid authored configs stop startup. The bundle's default config is only for direct local development with `npm start`.

Learn-style setup stores learner progress under `.quantum-session` in the practice workspace by default. The runtime remains reusable across workspaces. Submit reads the active server's state; the originating ID appears at `state.practiceId` and the authored version at `state.configVersion`.

## Native Submit contract

    main.sh → .codesignal/run_solution.sh → GET /api/run → JSON on stdout

Run `./main.sh` against the active local server. Both scripts can be invoked from another working directory. Set PORT for a nondefault port. Successful execution writes one JSON document to stdout. Failure exits nonzero and writes a diagnostic to stderr.

Editable-circuit JSON uses schema version 2, the practice and configuration identifiers, committed revision, ordered normalized gates, initial basis, bit order, basis labels, complex amplitudes, exact probabilities, optional shot counts with seed, and the learner's prediction. It describes the entire committed circuit even when the preview is inspecting an earlier step. Repeated reads do not mutate the session or sample again. Learn's AI grader compares this evidence with the authored criteria.

## Prepared circuit comparison

Use `configs/bell-bases.json` as the authored configuration for a comparison workspace. Both circuits start in 00. The two entries under `comparison.circuits` specify stable IDs, display labels and fixed preparation gates. One shared measurement control selects Z or X on both qubits. A fresh session starts in Z and subsequent visits restore the selected basis.

Comparison evidence uses schema version 3. Each circuit reports its authored gates and a separate measurement containing the selected basis, outcome labels in q1 q0 order, exact probabilities and the sums for matching and differing bits. The measurement transform is internal to the calculation. The learner's basis-change count and gate edits are separate from the authored circuits. The preset permits basis changes only. Predictions and completion criteria belong to the host exercise.

## Engine runtime packaging

Every push to `main` runs `.github/workflows/release.yml`: it runs the tests, packs the files listed in `base-task/runtime-files.txt` with `base-task/pack.sh`, and publishes them as `release.tar.gz` on the release `release-<commit>`. The release notes give the asset's SHA-256. Download that asset and run `python3 base-task/render.py COMMIT release.tar.gz SHA256 wrapper.md` with the full commit. The renderer checks each runtime file against Git and emits canonical Base Task Markdown that pins the release by commit and SHA-256. A new release changes nothing for learners until the base task is updated and exported.

At preview startup, the inherited .codesignal/setup.sh downloads the pinned release, verifies its digest, extracts it into a temporary directory outside the workspace, and points the ordinary setup script at it. Network failures are retried; a digest mismatch stops startup. The practice supplies its author-owned config separately. Local and Learn launches use the same configuration loader, session state, and Submit scripts. Set `QUANTUM_RUNTIME_URL` to test the launcher against a locally served release.

Keep every workspace file well under 100 KB: when Learn saves a session (before deleting it, for example when the learner opens another practice), it empties files over 102,400 bytes, and the next session for that practice is seeded from that save. A runtime stored in the workspace would come back empty and the preview would never load. The renderer refuses any rendered file over 90 KB, and `tests/release.test.js` replays a recreated session.
