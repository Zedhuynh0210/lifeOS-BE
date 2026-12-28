const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const swaggerJsdoc = require('swagger-jsdoc');

const ROOT_DIR = path.resolve(__dirname, '..');
const TARGET_DIRS = ['config', 'controllers', 'middleware', 'models', 'routes', 'scripts', 'tests', 'utils'];
const EXTRA_FILES = ['app.js', path.join('bin', 'www')];

function collectJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(fullPath);
    }
  }
  return results;
}

const filesToCheck = [];
for (const file of EXTRA_FILES) {
  const fullPath = path.join(ROOT_DIR, file);
  if (fs.existsSync(fullPath)) filesToCheck.push(fullPath);
}
for (const dir of TARGET_DIRS) {
  filesToCheck.push(...collectJsFiles(path.join(ROOT_DIR, dir)));
}

console.log(`Checking JavaScript syntax for ${filesToCheck.length} files...`);
for (const file of filesToCheck) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
console.log('Syntax check passed.');

console.log('Validating Swagger OpenAPI specification...');
const swaggerSpec = swaggerJsdoc({
  failOnErrors: true,
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'LifeOS API Documentation',
      version: '1.0.0',
    },
  },
  apis: [path.join(ROOT_DIR, 'routes', '*.js').replace(/\\/g, '/')],
});

const pathCount = Object.keys(swaggerSpec.paths || {}).length;
if (pathCount === 0) {
  throw new Error('Swagger spec generated 0 paths!');
}
console.log(`Swagger check passed (${pathCount} API paths detected).`);
