# GarmentCodeData local evaluation set

This is the existing V6 assignment. V5 and V6 share the same 92 test designs. The test set has already been evaluated in both versions. For tuning use validation. Reserve test for checking a fixed pipeline. Neither membership nor source files were changed.

Each directory under train, validation and test contains one garment ID with front.png, back.png, left.png, right.png, pattern.json and mesh.ply. The views were rendered locally from the original GarmentCodeData mesh. The left camera looks from negative X and the right camera from positive X. Raw pattern.json is the GarmentCodeData specification, distinct from a Formcut workspace export. The labels in manifest.csv use the original component naming rules. The 37 combined test outfits may need several templates.

In V9 open Local test set and choose Analyze four views for recognition or Compare with my pattern for silhouette optimization. The latter keeps the current draft. For validation or manual testing choose the four PNGs together. Do not feed the pattern or mesh to image recognition.

Rebuild and check from tee/studio with ../.venv/bin/python gcd/split9.py. Verification checks source bytes, decodes image headers, and detects cross-split duplicates by ID, canonical pattern, mesh and four-image hashes. This does not exclude parametrically similar designs.
