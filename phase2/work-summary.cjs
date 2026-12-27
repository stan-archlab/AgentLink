'use strict';

const hasOwn = Object.prototype.hasOwnProperty;

function createEmptySummary() {
  return {
    total: 0,
    consulted: 0,
    staged: 0,
    adopted: 0,
    rejected: 0,
    testsPassed: 0,
    testsFailed: 0,
    testsIncomplete: 0,
    pending: 0,
    unverified: 0,
  };
}

function isRecordObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readOwnString(record, fieldName) {
  try {
    if (!hasOwn.call(record, fieldName)) {
      return null;
    }
    const value = record[fieldName];
    return typeof value === 'string' ? value : null;
  } catch (_error) {
    return null;
  }
}

function classifyRow(row, summary) {
  if (!isRecordObject(row)) {
    summary.unverified += 1;
    return;
  }

  const status = readOwnString(row, 'status');
  switch (status) {
    case 'pending':
    case 'sending':
    case 'sent':
    case 'held':
      summary.pending += 1;
      return;
    case 'received':
      break;
    default:
      summary.unverified += 1;
      return;
  }

  const action = readOwnString(row, 'action');
  switch (action) {
    case 'ask':
      summary.consulted += 1;
      return;
    case 'deliver': {
      const verdict = readOwnString(row, 'verdict');
      switch (verdict) {
        case 'staged':
          summary.staged += 1;
          return;
        case 'adopted':
          summary.adopted += 1;
          return;
        case 'rejected':
          summary.rejected += 1;
          return;
        default:
          summary.unverified += 1;
          return;
      }
    }
    case 'test': {
      const outcome = readOwnString(row, 'outcome');
      switch (outcome) {
        case 'passed':
          summary.testsPassed += 1;
          return;
        case 'failed':
          summary.testsFailed += 1;
          return;
        case 'incomplete':
          summary.testsIncomplete += 1;
          return;
        default:
          summary.unverified += 1;
          return;
      }
    }
    default:
      summary.unverified += 1;
      return;
  }
}

function summarizeWork(rows) {
  const summary = createEmptySummary();
  if (!Array.isArray(rows)) {
    return summary;
  }

  const count = rows.length;
  summary.total = count;

  for (let index = 0; index < count; index += 1) {
    if (!hasOwn.call(rows, index)) {
      summary.unverified += 1;
      continue;
    }
    let row;
    try {
      row = rows[index];
    } catch (_error) {
      summary.unverified += 1;
      continue;
    }
    classifyRow(row, summary);
  }

  return summary;
}

module.exports = {
  summarizeWork,
};
