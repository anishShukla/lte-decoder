const LTESystemInformationDecoder = require('./lte_decoder.js');

const decoder = new LTESystemInformationDecoder();
decoder.setDebugMode(false);

// Replace with your captured hex payloads (spaces and case are OK)
const samples = {
  MIB: '00018800',
  SIB1: '00000000000000000000000000000000'
};

const results = decoder.decodeAll(samples);
console.log(JSON.stringify(results, null, 2));
