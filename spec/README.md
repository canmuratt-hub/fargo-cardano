# Protocol specification

This folder holds the **specification** of `fargo-cardano`: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

## Documents

- [`escrow.md`](escrow.md): FARGO delivery-confirmed stablecoin (`tUSDrf` / USDrf)
  escrow protocol gated by `contracts-library` Settings, with optional Midnight
  Compact Zero-Knowledge commitment anchoring.
