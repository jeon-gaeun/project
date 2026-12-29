const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/', (req, res) => {
  const categories = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM posts WHERE category_id = c.id) as post_count
    FROM categories c
    ORDER BY c.sort_order ASC, c.id ASC
  `).all();
  res.json({ categories });
});

module.exports = router;
