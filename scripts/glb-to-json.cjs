// Used by `npm run build:artifact`: hosts that do not serve .glb get the same models as glTF JSON.
// GLB -> glTF JSON with the binary chunk embedded as a base64 data URI (same content, JSON container).
const fs = require('fs')
for (const src of process.argv.slice(2)) {
  const b = fs.readFileSync(src)
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(src + ': not a GLB')
  const jsonLen = b.readUInt32LE(12)
  const json = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8'))
  const binStart = 20 + jsonLen
  if (binStart < b.length) {
    const binLen = b.readUInt32LE(binStart)
    const bin = b.subarray(binStart + 8, binStart + 8 + binLen)
    json.buffers[0].uri = 'data:application/octet-stream;base64,' + bin.toString('base64')
  }
  fs.writeFileSync(src.replace(/\.glb$/, '.json'), JSON.stringify(json))
  fs.unlinkSync(src)
}
