const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
    const safeExt = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext) ? ext : '.png';
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
    cb(null, unique);
  },
});

function imageFileFilter(_req, file, cb) {
  const allowedMimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  if (allowedMimes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('이미지 파일(JPG, PNG, GIF, WEBP)만 업로드할 수 있습니다.'));
  }
}

const uploadImages = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB
  },
});

function deleteUploadFile(urlPath) {
  if (!urlPath || typeof urlPath !== 'string') return;
  if (!urlPath.startsWith('/uploads/')) return;
  const filename = path.basename(urlPath);
  if (!filename || filename === '.gitkeep') return;
  const fullPath = path.join(UPLOAD_DIR, filename);
  const resolved = path.resolve(fullPath);
  if (!resolved.startsWith(path.resolve(UPLOAD_DIR))) return;
  try {
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch (err) {
    console.error('파일 삭제 실패:', resolved, err.message);
  }
}

function deleteUploadFiles(urls) {
  if (!Array.isArray(urls)) return;
  for (const url of urls) {
    deleteUploadFile(url);
  }
}

function extractRemovedImages(oldUrls = [], newUrls = []) {
  const keepSet = new Set(Array.isArray(newUrls) ? newUrls : []);
  return (Array.isArray(oldUrls) ? oldUrls : []).filter((u) => !keepSet.has(u));
}

module.exports = {
  UPLOAD_DIR,
  uploadImages,
  deleteUploadFile,
  deleteUploadFiles,
  extractRemovedImages,
};
