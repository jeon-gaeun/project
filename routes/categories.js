const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/', (_req, res) => {
  const categories = db
    .prepare('SELECT id, name, slug, description, icon, sort_order FROM categories ORDER BY sort_order ASC, id ASC')
    .all();
  res.json({ categories });
});

module.exports = router;
