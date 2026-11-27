const fs = require('fs')

const key = process.env.OPENWEATHER_API_KEY
if (!key) {
  console.error('Missing OPENWEATHER_API_KEY environment variable')
  process.exit(1)
}

fs.writeFileSync(
  'config.js',
  `window.APP_CONFIG = { OPENWEATHER_API_KEY: ${JSON.stringify(key)} };\n`
)
console.log('config.js generated')