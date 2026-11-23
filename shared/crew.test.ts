import test from 'node:test';
import assert from 'node:assert/strict';
import { oversees } from './crew';

const task = { assignees: [7], departments: ['Mechanical'] };
const board = { scrumMasters: [9], department: null };

test('coaches and captains oversee every task', () => {
  assert.equal(oversees({ id: 1, roles: ['Coach'], departments: [] }, task, board), true);
  assert.equal(oversees({ id: 2, roles: ['Team Captain'], departments: [] }, { assignees: [], departments: [] }, null), true);
});

test('plain members oversee nothing, even tasks they are assigned to', () => {
  assert.equal(oversees({ id: 7, roles: ['Team Member'], departments: ['Mechanical'] }, task, board), false);
});

test('a leader assigned to the task oversees it (string ids from the client too)', () => {
  assert.equal(oversees({ id: 7, roles: ['SCRUM Master'], departments: [] }, { assignees: ['7'] }, null), true);
});

test('SCRUM Masters oversee tasks on boards they run, not other boards', () => {
  const sm = { id: 9, roles: ['SCRUM Master'], departments: [] };
  assert.equal(oversees(sm, { assignees: [], departments: [] }, board), true);
  assert.equal(oversees(sm, { assignees: [], departments: [] }, { scrumMasters: [3] }), false);
});

test('Department Heads oversee tasks in their departments, by tag or by board', () => {
  const head = { id: 4, roles: ['Department Head'], departments: ['Mechanical'] };
  assert.equal(oversees(head, task, null), true);
  assert.equal(oversees(head, { assignees: [], departments: [] }, { department: 'Mechanical' }), true);
  assert.equal(oversees(head, { assignees: [], departments: ['Electrical'] }, { department: 'Electrical' }), false);
});
