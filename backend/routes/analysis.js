const express = require('express');
const Result = require('../models/result');
const runner = require('../services/analysis-runner');

const router = express.Router();

function knownType(req, res, next) {
  if (!Object.hasOwn(runner.ANALYSES, req.params.type)) {
    return res.status(404).json({ error: 'Unknown analysis type' });
  }
  next();
}

// the dashboards ask for this every few seconds: the latest run with its pipeline steps,
// and whether another run is waiting. runs start on their own when records change
router.get('/analysis/status', (req, res) => {
  res.json(runner.status());
});

// the dashboards use this. it just reads the newest saved result from mongodb,
// so the page loads fast without running the whole analysis again
router.get('/results/:type/latest', knownType, async (req, res, next) => {
  try {
    const result = await Result.findOne({ type: req.params.type })
      .sort({ generated_at: -1 })
      .select('-__v')
      .lean();
    if (!result) return res.status(404).json({ error: 'No results yet, the first analysis is still running' });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
