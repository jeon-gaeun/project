const fs = require('fs');
const path = require('path');

const uploadDir = path.join(__dirname, '..', 'uploads');

function extractPostImageUrls(post) {
  if (!post) return [];
  const urls = new Set();
  if (post.image_url && typeof post.image_url === 'string') {
    urls.add(post.image_url);
  }
  if (post.images) {
    try {
      const parsed = JSON.parse(post.images);
      if (Array.isArray(parsed)) {
        for (const u of parsed) {
          if (typeof u === 'string' && u) urls.add(u);
        }
      }
    } catch (_) {}
  }
  return Array.from(urls);
}

function deleteUploadedFiles(urls) {
  if (!Array.isArray(urls)) return;
  for (const url of urls) {
    if (typeof url !== 'string' || !url.startsWith('/uploads/')) continue;
    const filename = path.basename(url);
    if (!filename) continue;
    const filePath = path.join(uploadDir, filename);
    fs.unlink(filePath, (err) => {
      if (err && err.code !== 'ENOENT') {
        console.error('Failed to delete uploaded file:', filePath, err);
      }
    });
  }
}

module.exports = { extractPostImageUrls, deleteUploadedFiles };
