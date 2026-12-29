const fs = require('fs');
const path = require('path');
const multer = require('multer');

const uploadsDir = path.join(__dirname, '..', 'uploads');

function ensureUploadsDir() {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
}

ensureUploadsDir();

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureUploadsDir();
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.png';
    const safeExt = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext) ? ext : '.png';
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${unique}${safeExt}`);
  }
});

function imageFileFilter(req, file, cb) {
  const allowedMimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  if (allowedMimes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('이미지 파일(jpg, png, gif, webp)만 업로드할 수 있습니다.'));
  }
}

const upload = multer({
  storage,
  limits: {
    fileSize: 15 * 1024 * 1024 // 15MB
  },
  fileFilter: imageFileFilter
});

function deleteUploadedFiles(urls) {
  if (!urls) return;
  const list = Array.isArray(urls) ? urls : [urls];
  for (const url of list) {
    if (!url || typeof url !== 'string') continue;
    if (!url.startsWith('/uploads/')) continue;
    const filename = path.basename(url);
    const filePath = path.join(uploadsDir, filename);
    if (filePath.startsWith(uploadsDir) && fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (err) {
        console.error('Failed to delete upload file:', filePath, err.message);
      }
    }
  }
}

module.exports = {
  uploadsDir,
  ensureUploadsDir,
  upload,
  deleteUploadedFiles
};
