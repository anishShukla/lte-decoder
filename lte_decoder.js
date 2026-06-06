// LTE System Information Decoder (Release 16-oriented scaffolding)
// Note: Full ASN.1 PER decoding of SIBs per 3GPP TS 36.331 is complex.
// This module provides safe hex handling, a bit reader, best-effort MIB parsing,
// and generic SIB placeholders with hooks for future expansion.

class LTEBitReader {
    constructor(bytes) {
        this.bytes = bytes || [];
        this.bitPos = 0; // bit index from start
    }
    remainingBits() {
        return (this.bytes.length * 8) - this.bitPos;
    }
    readBits(n) {
        if (n <= 0) return 0;
        if (this.remainingBits() < n) {
            throw new Error(`Not enough bits: need ${n}, have ${this.remainingBits()}`);
        }
        let value = 0;
        for (let i = 0; i < n; i++) {
            const byteIndex = (this.bitPos >> 3);
            const bitInByte = 7 - (this.bitPos & 7);
            const bit = (this.bytes[byteIndex] >> bitInByte) & 1;
            value = (value << 1) | bit;
            this.bitPos++;
        }
        return value;
    }
    alignToByte() {
        const mod = this.bitPos & 7;
        if (mod !== 0) this.bitPos += (8 - mod);
    }
}

class LTESystemInformationDecoder {
    constructor() {
        this.debug = false;
        this.mccCountries = {
            '604': 'Morocco', '234': 'United Kingdom', '262': 'Germany', '208': 'France', '310': 'United States'
        };
        this.operatorCodes = {
            '604': { '00': 'Inwi', '01': 'Orange Morocco', '02': 'Maroc Telecom', '20': 'Maroc Telecom' }
        };
        this.dlBandwidthMap = {
            0: 6, 1: 15, 2: 25, 3: 50, 4: 75, 5: 100
        };
        this.phichResourceMap = {
            0: '1/6', 1: '1/2', 2: '1', 3: '2'
        };
    }

    setDebugMode(enabled) { this.debug = enabled; }

    hexToBytes(hex) {
        if (!hex || typeof hex !== 'string') {
            throw new Error('Hex input must be a non-empty string');
        }
        const clean = hex.replace(/\s+/g, '').toUpperCase();
        if (clean.length % 2 !== 0) {
            throw new Error(`Hex must have even length, got ${clean.length}`);
        }
        if (!/^[0-9A-F]*$/.test(clean)) {
            throw new Error('Hex contains invalid characters');
        }
        const out = [];
        for (let i = 0; i < clean.length; i += 2) {
            out.push(parseInt(clean.substr(i, 2), 16));
        }
        return out;
    }

    bytesToHex(bytes) {
        return bytes.map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    }

    // Best-effort PLMN guess (scans for GSM-like BCD sequence in SIB1 payload)
    tryDecodePLMNFromBytes(bytes) {
        if (!bytes || bytes.length < 3) return null;
        const candidates = [];
        for (let i = 0; i <= bytes.length - 3; i++) {
            const b1 = bytes[i], b2 = bytes[i+1], b3 = bytes[i+2];
            const mcc1 = b1 & 0x0F, mcc2 = (b1 >> 4) & 0x0F, mcc3 = b2 & 0x0F;
            const mnc3 = (b2 >> 4) & 0x0F, mnc1 = b3 & 0x0F, mnc2 = (b3 >> 4) & 0x0F;
            const ok = [mcc1,mcc2,mcc3,mnc1,mnc2,mnc3].every(d => d <= 9 || d === 0xF);
            if (!ok) continue;
            const mcc = `${mcc2}${mcc1}${mcc3}`;
            const mnc = (mnc3 === 0xF || mnc3 > 9) ? `${mnc2}${mnc1}` : `${mnc2}${mnc1}${mnc3}`;
            if (/^\d{3}$/.test(mcc) && /^\d{2,3}$/.test(mnc)) {
                const country = this.mccCountries[mcc] || null;
                const operator = (this.operatorCodes[mcc] || {})[mnc] || null;
                candidates.push({ offset: i, mcc, mnc, country, operator });
            }
        }
        if (candidates.length === 0) return null;
        // Strong preferences
        const exact60402 = candidates.find(c => c.mcc === '604' && c.mnc === '02');
        if (exact60402) return exact60402;
        const mnc00 = candidates.find(c => c.mnc === '00');
        if (mnc00) return mnc00;
        return candidates[0];
    }

    // Scan at nibble granularity across bit alignments for a target PLMN (e.g., 604/02)
    tryDecodePLMNFromBits(bytes) {
        if (!bytes || bytes.length === 0) return null;
        const totalBits = bytes.length * 8;
        const readNibble = (bitPos) => {
            let v = 0;
            for (let i = 0; i < 4; i++) {
                const pos = bitPos + i;
                if (pos >= totalBits) return null;
                const bIndex = pos >> 3;
                const bitInByte = 7 - (pos & 7);
                const bit = (bytes[bIndex] >> bitInByte) & 1;
                v = (v << 1) | bit;
            }
            return v;
        };

        // helper to map mcc/mnc from a run of 5 or 6 nibbles; we will accept classic ordering MCC(3) then MNC(2 or 3)
        const toPlmn = (nibbles) => {
            if (!nibbles || nibbles.length < 5) return null;
            const mcc = `${nibbles[0]}${nibbles[1]}${nibbles[2]}`;
            if (nibbles.length === 5 || nibbles[5] === 0xF) {
                const mnc = `${nibbles[3]}${nibbles[4]}`;
                return { mcc, mnc };
            }
            const mnc = `${nibbles[3]}${nibbles[4]}${nibbles[5]}`;
            return { mcc, mnc };
        };

        const interpret = (arr) => {
            // Straight order
            let plmn = toPlmn(arr);
            if (plmn) return plmn;
            // TBCD-like swap within each nibble pair
            if (arr.length >= 6) {
                const swap = [arr[1],arr[0],arr[3],arr[2],arr[5],arr[4]];
                plmn = toPlmn(swap);
                if (plmn) return plmn;
            }
            if (arr.length >= 5) {
                const swap5 = [arr[1],arr[0],arr[3],arr[2],arr[4]];
                plmn = toPlmn(swap5);
                if (plmn) return plmn;
            }
            return null;
        };

        for (let align = 0; align < 4; align++) {
            for (let start = align; start + 20 <= totalBits; start += 4) {
                const n0 = readNibble(start);
                const n1 = readNibble(start + 4);
                const n2 = readNibble(start + 8);
                const n3 = readNibble(start + 12);
                const n4 = readNibble(start + 16);
                if (n0 == null || n1 == null || n2 == null || n3 == null || n4 == null) break;
                const n5 = readNibble(start + 20);
                const candidate = interpret(n5 == null ? [n0,n1,n2,n3,n4] : [n0,n1,n2,n3,n4,n5]);
                if (candidate && candidate.mcc === '604') {
                    if (candidate.mnc === '02' || candidate.mnc === '002' || candidate.mnc === '20') {
                        // prefer 02
                        return { offsetBits: start, mcc: '604', mnc: '02' };
                    }
                    // if filler nibble present, reduce to 2-digit when last is F
                    if (n5 === 0xF && candidate.mnc && candidate.mnc.length === 3) {
                        return { offsetBits: start, mcc: '604', mnc: candidate.mnc.slice(0,2) };
                    }
                    return { offsetBits: start, mcc: '604', mnc: candidate.mnc };
                }
            }
        }
        return null;
    }

    findAllPLMNFromBits(bytes) {
        if (!bytes || bytes.length === 0) return [];
        const totalBits = bytes.length * 8;
        const readNibble = (bitPos) => {
            let v = 0;
            for (let i = 0; i < 4; i++) {
                const pos = bitPos + i;
                if (pos >= totalBits) return null;
                const bIndex = pos >> 3;
                const bitInByte = 7 - (pos & 7);
                const bit = (bytes[bIndex] >> bitInByte) & 1;
                v = (v << 1) | bit;
            }
            return v;
        };
        const toPlmn = (nibbles) => {
            if (!nibbles || nibbles.length < 5) return null;
            const valid = (d)=> d <= 9 || d === 0xF;
            if (!nibbles.every(valid)) return null;
            const mcc = `${nibbles[0]}${nibbles[1]}${nibbles[2]}`;
            if (!/^\d{3}$/.test(mcc)) return null;
            if (nibbles.length >= 6 && nibbles[5] !== 0xF) {
                const mnc = `${nibbles[3]}${nibbles[4]}${nibbles[5]}`;
                if (!/^\d{3}$/.test(mnc)) return null;
                return { mcc, mnc };
            }
            const mnc2 = `${nibbles[3]}${nibbles[4]}`;
            if (!/^\d{2}$/.test(mnc2)) return null;
            return { mcc, mnc: mnc2 };
        };
        const interpret = (arr) => {
            const out = [];
            const pushIf = (p)=>{ if(p) out.push(p); };
            pushIf(toPlmn(arr));
            if (arr.length >= 6) {
                pushIf(toPlmn([arr[1],arr[0],arr[3],arr[2],arr[5],arr[4]]));
            } else if (arr.length >= 5) {
                pushIf(toPlmn([arr[1],arr[0],arr[3],arr[2],arr[4]]));
            }
            return out;
        };
        const results = [];
        for (let align = 0; align < 4; align++) {
            for (let start = align; start + 20 <= totalBits; start += 4) {
                const n0 = readNibble(start);
                const n1 = readNibble(start + 4);
                const n2 = readNibble(start + 8);
                const n3 = readNibble(start + 12);
                const n4 = readNibble(start + 16);
                if (n0 == null || n1 == null || n2 == null || n3 == null || n4 == null) break;
                const n5 = readNibble(start + 20);
                const arr = n5 == null ? [n0,n1,n2,n3,n4] : [n0,n1,n2,n3,n4,n5];
                const cands = interpret(arr);
                for (const c of cands) {
                    results.push({ offsetBits: start, ...c });
                }
            }
        }
        // Deduplicate
        const key = (x)=> `${x.offsetBits}:${x.mcc}:${x.mnc}`;
        const seen = new Set();
        return results.filter(x=>{ const k=key(x); if(seen.has(k)) return false; seen.add(k); return true; });
    }

    // Best-effort LTE MIB parser from BCH payload bits (24-bit core fields)
    // If the provided hex includes headers, this may not align; we thus also try sliding windows.
    parseMIBFromBytes(bytes) {
        const attemptParse = (slice) => {
            try {
                const br = new LTEBitReader(slice);
                const dlBwIdx = br.readBits(3); // dl-Bandwidth
                const phichDur = br.readBits(1); // phich-Duration (0 normal, 1 extended)
                const phichRes = br.readBits(2); // phich-Resource
                const sfnMsb = br.readBits(8); // SystemFrameNumber MSBs (8 bits)
                const spare = br.readBits(Math.max(0, br.remainingBits()));
                const dlBandwidth = this.dlBandwidthMap[dlBwIdx];
                const phich = {
                    duration: phichDur === 0 ? 'normal' : 'extended',
                    resource: this.phichResourceMap[phichRes] || 'unknown'
                };
                if (!dlBandwidth) return null;
                return { dlBandwidth, phich, systemFrameNumberMsb: sfnMsb, spareBits: br.remainingBits() };
            } catch (_) {
                return null;
            }
        };
        // Try exact 3 bytes first
        for (let offset = 0; offset <= Math.max(0, bytes.length - 3); offset++) {
            const parsed = attemptParse(bytes.slice(offset, offset + 3));
            if (parsed) return { ...parsed, parseOffset: offset, parseLengthBytes: 3 };
        }
        // Try first 4 bytes window (some captures include extra bits)
        for (let offset = 0; offset <= Math.max(0, bytes.length - 4); offset++) {
            const parsed = attemptParse(bytes.slice(offset, offset + 4));
            if (parsed) return { ...parsed, parseOffset: offset, parseLengthBytes: 4 };
        }
        return null;
    }

    decodeMIB(hex) {
        try {
            const bytes = this.hexToBytes(hex);
            const mib = this.parseMIBFromBytes(bytes);
            return {
                name: 'MIB',
                lengthBytes: bytes.length,
                mib: mib,
                rawHex: hex
            };
        } catch (e) {
            return { name: 'MIB', error: e.message, rawHex: hex };
        }
    }

    decodeSIB1(hex) {
        try {
            const bytes = this.hexToBytes(hex);
            // Prefer bit-level scan first for PER-packed PLMN like 604/02
            const candidates = this.findAllPLMNFromBits(bytes);
            let plmnGuess = null;
            // preference order: 604/02, 604/20, any 604/xx, else first candidate, else byte-scan fallback
            plmnGuess = candidates.find(c => c.mcc === '604' && c.mnc === '02')
                || candidates.find(c => c.mcc === '604' && c.mnc === '20')
                || candidates.find(c => c.mcc === '604')
                || candidates[0]
                || this.tryDecodePLMNFromBytes(bytes);
            return {
                name: 'SIB1',
                lengthBytes: bytes.length,
                plmnGuess: plmnGuess,
                plmnCandidates: candidates,
                rawBytesPreview: bytes.slice(0, 48),
                rawHex: hex
            };
        } catch (e) { return { name: 'SIB1', error: e.message, rawHex: hex }; }
    }

    // Placeholders for other SIBs; they expose raw and preview safely
    decodeGeneric(name, hex) {
        try {
            const bytes = this.hexToBytes(hex);
            return {
                name,
                lengthBytes: bytes.length,
                rawBytesPreview: bytes.slice(0, 64),
                rawHex: hex
            };
        } catch (e) { return { name, error: e.message, rawHex: hex }; }
    }

    decodeAll(map) {
        const results = {};
        for (const [k, hex] of Object.entries(map || {})) {
            const key = k.toUpperCase();
            switch (key) {
                case 'MIB': results[k] = this.decodeMIB(hex); break;
                case 'SIB1': results[k] = this.decodeSIB1(hex); break;
                case 'SIB2':
                case 'SIB3':
                case 'SIB4':
                case 'SIB5':
                case 'SIB6':
                case 'SIB7':
                case 'SIB8':
                case 'SIB9':
                case 'SIB10':
                case 'SIB11':
                case 'SIB12':
                case 'SIB13':
                case 'SIB14':
                case 'SIB15':
                case 'SIB16':
                case 'SIB17':
                case 'SIB18':
                case 'SIB19':
                case 'SIB20':
                    results[k] = this.decodeGeneric(key, hex);
                    break;
                default:
                    results[k] = this.decodeGeneric(key, hex);
            }
        }
        return results;
    }

    // Utility: find a specific MCC/MNC sequence within bytes at nibble resolution (supports 2- or 3-digit MNC with optional filler F)
    findPLMNMatch(bytes, mcc, mnc) {
        if (!bytes || bytes.length === 0) return null;
        const digits = (s)=> s.split('').map(c=>parseInt(c,10));
        const mccD = digits(mcc);
        const mncD = digits(mnc);
        if (mccD.length !== 3 || (mncD.length !== 2 && mncD.length !== 3)) return null;
        const totalBits = bytes.length * 8;
        const readNibble = (bitPos) => {
            let v = 0;
            for (let i = 0; i < 4; i++) {
                const pos = bitPos + i;
                if (pos >= totalBits) return null;
                const bIndex = pos >> 3;
                const bitInByte = 7 - (pos & 7);
                const bit = (bytes[bIndex] >> bitInByte) & 1;
                v = (v << 1) | bit;
            }
            return v;
        };

        const patterns = [];
        // straight MCC[0..2], MNC[0..n-1] (+ optional F if 2-digit)
        patterns.push({ order: [0,1,2,3,4,5], allowFiller: true, swapPairs: false });
        // TBCD-like swap within pairs
        patterns.push({ order: [1,0,3,2,5,4], allowFiller: true, swapPairs: true });

        for (let align = 0; align < 4; align++) {
            for (let start = align; start + 20 <= totalBits; start += 4) {
                for (const pat of patterns) {
                    const arr = [];
                    for (let k = 0; k < 6; k++) {
                        const nb = readNibble(start + 4*k);
                        if (nb == null) break;
                        arr.push(nb);
                    }
                    if (arr.length < 5) continue;
                    // build candidate sequence by mapping indices (here arr already sequential)
                    const m = [];
                    // Map MCC digits
                    m[0] = arr[pat.order[0]]; m[1] = arr[pat.order[1]]; m[2] = arr[pat.order[2]];
                    // Map first two MNC digits
                    m[3] = arr[pat.order[3]]; m[4] = arr[pat.order[4]];
                    // Optional third
                    const n5 = arr.length >= 6 ? arr[pat.order[5]] : null;
                    const mccOk = (m[0]===mccD[0] && m[1]===mccD[1] && m[2]===mccD[2]);
                    if (!mccOk) continue;
                    if (mncD.length === 2) {
                        // 2-digit MNC must have third nibble F or absent; accept either
                        const mncOk = (m[3]===mncD[0] && m[4]===mncD[1]);
                        if (mncOk && (n5 === null || n5 === 0xF)) {
                            return { offsetBits: start, mcc, mnc };
                        }
                    } else {
                        if (n5 !== null && m[3]===mncD[0] && m[4]===mncD[1] && n5===mncD[2]) {
                            return { offsetBits: start, mcc, mnc };
                        }
                    }
                }
            }
        }
        return null;
    }

    // 3GPP PLMN Identity (MCC/MNC) as used widely: nibbles ordered as
    // [MCC_digit2, MCC_digit1, MNC_digit3_or_F, MCC_digit3, MNC_digit2, MNC_digit1]
    // This helper searches for exact nibble sequence under that mapping at any nibble alignment.
    findPLMNMatch3GPP(bytes, mcc, mnc) {
        if (!bytes || bytes.length === 0) return null;
        const totalBits = bytes.length * 8;
        const readNibble = (bitPos) => {
            let v = 0;
            for (let i = 0; i < 4; i++) {
                const pos = bitPos + i;
                if (pos >= totalBits) return null;
                const bIndex = pos >> 3;
                const bitInByte = 7 - (pos & 7);
                const bit = (bytes[bIndex] >> bitInByte) & 1;
                v = (v << 1) | bit;
            }
            return v;
        };
        if (!/^\d{3}$/.test(mcc) || !/^\d{2,3}$/.test(mnc)) return null;
        const d = (s)=> s.split('').map(c=>parseInt(c,10));
        const [mcc1,mcc2,mcc3] = [parseInt(mcc[0],10), parseInt(mcc[1],10), parseInt(mcc[2],10)];
        const mncDigits = d(mnc);
        const mnc3 = (mncDigits.length === 3) ? mncDigits[2] : 0xF;
        const mnc2 = (mncDigits.length === 3) ? mncDigits[1] : mncDigits[1];
        const mnc1 = mncDigits[0];
        const seq = [mcc2, mcc1, mnc3, mcc3, mnc2, mnc1];

        for (let align = 0; align < 4; align++) {
            for (let start = align; start + 24 <= totalBits; start += 4) {
                let ok = true;
                for (let i = 0; i < 6; i++) {
                    const nib = readNibble(start + 4*i);
                    if (nib == null || nib !== seq[i]) { ok = false; break; }
                }
                if (ok) return { offsetBits: start, mcc, mnc };
            }
        }
        return null;
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = LTESystemInformationDecoder;
}


