# Tagged external TileJSON confirms cross-response contamination
Run 52251031512 exact commit 0511bea07582c40d93b8e0ce0be496acdb990c2e.
The two hosted WebKit archives verified SHA256 and ZIP CRC:
18032280954 d6e0b8d36d820f7c0c981682b5f22eab7d68963ea350dc74766417d6b8d009c9
18031497226 fab39485fba990caa9a383556ec407c8bf63f7a9df258e112fdbdaf046964d87

Tagged only unrelated synthetic external TileJSON; same loopback PNG, same native
manager and same actual Canvas rail/relief cases. Both cases 81/81 bitmap
inputs fail; independent Node hash of transferred Blob bytes
86b13f77b2e413e67cfe3bc795b529077daa47b5cf27a8b548c4524958e10e9c,
154 bytes, exactly the tagged external JSON including unique marker
atlas-test-only-external-tag-0740. Blob.size still 2129. Actual worker
Response.arrayBuffer still correct PNG SHA36c5df5c...
External abort/CSP, no fixture fulfillment: both 81/81 attempts fail,
Blob.arrayBuffer NotReadableError and FileReader error. No raw byte capture
qualified, so diagnostic job correctly red, not a product acceptance pass.
Direct worker Response.arrayBuffer remains correct 2129-byte PNG. Both
arms still fallback to 1080 rail and 3224 contour pixels. This is a
causal test-environment Blob contamination discriminator, not proof of live
production WebKit corruption. Next test byte-backed new Blob and clean
loopback native WebKit without harness target external fulfillment; retain
numeric/visual parity and separate production acceptance. No product edits.
