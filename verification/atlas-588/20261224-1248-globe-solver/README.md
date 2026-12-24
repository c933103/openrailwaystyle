# Globe zoom-solver observation, Dec 24 12:48 UTC

Exact merged application main 398542a1ad5ee3f26a356b8a3563b8ae944202c8, Chrome159.0.8154.112, local controlled fixture providers and the actual mounted globe camera helper operating on cloned live transforms. No production change. At z2.2, latitude55°, untilted, x86/y220, the first incremental zoom exact solver preserved its anchor within 4e-10 CSS px; final heuristic blending displaced it by 3.2493 px. Subsequent 23 steps returned the then-current anchors accurately but settled 8.7700 px away from the original witness, at both longitude20° and 179.8°. This distinguishes blend hysteresis from the exact solver on those paths. Expanded 108 paths per mode; 94 started and remained on the globe in each. Stock worst return 8.7700 px, maximum per-step neighboring-landmark motion 17.3681 px. Experimental exact-only override worst return 3.0351 px, neighbor motion 19.0708 px; two equivalent low-zoom cases increased worst step motion from 6.0539 to 19.0708 px. It is not a general fix, and off-globe, mixed touch, physical and installed acceptance remain unresolved. No claim that the heuristic itself is unnecessary. Future work must preserve local anchor and neighboring continuity near the limb and through changing heuristic regime. Both instrumented scripts and full outputs in the following concatenated archive. SHA-256 76ebe337278f6f3d35f2cac926ec1c99c40734b52587f7e0bccfbabac7b1d297.

globe-part-00 acaeeb606ddb888a069f0e3134aff7fe3a633a00a8fe48b5e5267d8245ceae48
globe-part-01 ea2d73eb9ed12ff594d1d843968ad62552aef95eea3b76a7266f80645203d8db
globe-part-02 113ae560b5ea001c5f2db09a78d15356c518dd433c49f8e96c92121a4f002636
globe-part-03 33e101aedb685039ab1e825e0d2c924bc39ca50bd552e3086055bb8306f1526c
globe-part-04 6cb146a4ed9a0f8bf28b2153670295e66584ad18e9e2b2efb4779a60c9d67dc4
globe-part-05 0656a84b771913a44de989a6904c19e035f69d59f139a3b4c28190e77f7de22d
globe-part-06 fca5a7686314a76af16ec8a6d299bce1994326de0e84da40f2b6b69296c3faad
globe-part-07 6f28af99ff9db7e2bc3c7b7336daeea45d5761e4f0a75958612870dd5d9733d9
globe-part-08 aa768df1c4e3969d88f0a9bfb7dc49870bfed75b072bdc5cd5b21240e5ffccfd
globe-part-09 61246dbb7f10506357f06be9c6b4270fced65c20f99d4638da9c7d06ec57263e
globe-part-10 d1cd03b3fb46517b212553454e6e9dbd54a31585422b79d0d5d427176c73fcba
globe-part-11 663c2a717029893dadd77f44e810461a25dc36276bb5bde6bae63355fc8385b8
globe-part-12 a31af6a61e4fb091724d7173a54a4acda774e405a6bc6bfffae3271c66ae4200
globe-part-13 d9563373effc623bbeb0cc067bbd0593e5cfca9974eafca94e3421f2f07df488
globe-part-14 df51f055dc186280b43e9c9553980fb764c8050e225aa9f761bb4f2d840298ac
globe-part-15 735e36d79adc6fca5babb8359f997b7203fd3b4cc62002fa2802f1d3ccb1eb1d
globe-part-16 856aad1b9a266b1d21488155f11b429641769c5436c03503bfc4697d2a695db9
globe-part-17 1fa81cd90a92fa6f6bcef40f3d2f0704a86396504e648b7fb6a4736b637a69a1
