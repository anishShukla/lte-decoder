# LTE System Information Decoder

A lightweight JavaScript library for decoding LTE **MIB** and **SIB** hex payloads. It provides safe hex handling, a bit-level reader, best-effort MIB parsing, and PLMN detection in SIB1 — without external dependencies.

> **Note:** Full ASN.1 PER decoding of all SIBs per [3GPP TS 36.331](https://www.3gpp.org/DynaReport/36331.htm) is complex. This module focuses on practical, best-effort decoding of common fields from raw hex captures.

## Features

- **Zero dependencies** — pure JavaScript, works in Node.js and the browser
- **MIB decoding** — DL bandwidth, PHICH configuration, SFN MSBs
- **SIB1 PLMN detection** — bit-level and byte-level scanning for MCC/MNC (including 3GPP TBCD nibble ordering)
- **Batch decoding** — decode MIB, SIB1, and SIB2–SIB20 placeholders in one call
- **Robust hex input** — accepts spaced or unspaced hex strings; validates length and characters

## Requirements

- **Node.js** 12 or later (for `require` / `module.exports`)
- **Or any modern browser** when loaded as a script tag (no bundler required)

No `npm install` is needed — there are no runtime dependencies.

## Installation

### Node.js

Clone or copy this repository, then require the module:

```bash
git clone https://github.com/anishShukla/lte-decoder.git
cd lte-decoder
```

```javascript
const LTESystemInformationDecoder = require('./lte_decoder.js');
```

### Browser

```html
<script src="lte_decoder.js"></script>
<script>
  const decoder = new LTESystemInformationDecoder();
</script>
```

## Quick start

```javascript
const LTESystemInformationDecoder = require('./lte_decoder.js');

const decoder = new LTESystemInformationDecoder();

// Decode a single MIB
const mib = decoder.decodeMIB('00018800');
console.log(mib);

// Decode SIB1 and extract PLMN guess
const sib1 = decoder.decodeSIB1('YOUR_SIB1_HEX_HERE');
console.log(sib1.plmnGuess);

// Decode multiple SIBs at once
const results = decoder.decodeAll({
  MIB: '00018800',
  SIB1: 'YOUR_SIB1_HEX_HERE',
  SIB2: 'YOUR_SIB2_HEX_HERE'
});
console.log(results);
```

Run the included example:

```bash
node example.js
```

## API

### `new LTESystemInformationDecoder()`

Creates a decoder instance.

### `setDebugMode(enabled)`

Enable or disable debug logging.

### `hexToBytes(hex)` / `bytesToHex(bytes)`

Convert between hex strings and byte arrays.

### `decodeMIB(hex)`

Parses the Master Information Block. Returns DL bandwidth (MHz), PHICH duration/resource, and SFN MSB fields when the payload aligns with the expected BCH bit layout.

### `decodeSIB1(hex)`

Scans SIB1 payload for PLMN identity (MCC/MNC). Returns `plmnGuess`, `plmnCandidates`, and a raw byte preview.

### `decodeGeneric(name, hex)`

Safe placeholder for SIB2–SIB20 and other messages — returns length, hex, and a byte preview.

### `decodeAll(map)`

Decodes an object of SIB names to hex strings, e.g. `{ MIB: '...', SIB1: '...' }`.

### PLMN utilities

| Method | Description |
|--------|-------------|
| `tryDecodePLMNFromBytes(bytes)` | Byte-aligned GSM-style BCD PLMN scan |
| `tryDecodePLMNFromBits(bytes)` | Bit-aligned scan with TBCD nibble handling |
| `findAllPLMNFromBits(bytes)` | Returns all PLMN candidates found in a payload |
| `findPLMNMatch(bytes, mcc, mnc)` | Search for a specific MCC/MNC at nibble resolution |
| `findPLMNMatch3GPP(bytes, mcc, mnc)` | Search using 3GPP PLMN nibble ordering |

## Response shape (examples)

**MIB**

```json
{
  "name": "MIB",
  "lengthBytes": 4,
  "mib": {
    "dlBandwidth": 25,
    "phich": { "duration": "normal", "resource": "1/6" },
    "systemFrameNumberMsb": 0,
    "parseOffset": 0,
    "parseLengthBytes": 3
  },
  "rawHex": "00018800"
}
```

**SIB1**

```json
{
  "name": "SIB1",
  "lengthBytes": 32,
  "plmnGuess": {
    "offsetBits": 12,
    "mcc": "604",
    "mnc": "02",
    "country": "Morocco",
    "operator": "Maroc Telecom"
  },
  "plmnCandidates": [],
  "rawBytesPreview": [0, 0, 0, ...],
  "rawHex": "..."
}
```

## Limitations

- MIB parsing uses a sliding window; captures with extra headers or padding may need alignment tuning.
- SIB1 PLMN detection is heuristic — it does not perform full ASN.1 PER decode of `SystemInformationBlockType1`.
- SIB2–SIB20 return raw previews only; field-level decode is not implemented in this module.
- Built-in MCC/country and operator lookup tables cover a small subset of networks and can be extended in source.

## Project structure

```
lte-decoder/
├── lte_decoder.js   # Main decoder (single file, no dependencies)
├── example.js       # Usage example
├── package.json
├── README.md
└── .gitignore
```

## License

MIT

## Contributing

Issues and pull requests are welcome. When submitting hex samples, please use anonymized or synthetic payloads where possible.

## References

- [3GPP TS 36.331](https://www.3gpp.org/DynaReport/36331.htm) — E-UTRA RRC Protocol specification
- [3GPP TS 36.211](https://www.3gpp.org/DynaReport/36211.htm) — Physical channels and modulation (MIB/BCH)
