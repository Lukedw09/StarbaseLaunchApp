'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const G = require('../js/geo.js');
const flight15 = require('../data/missions/flight-15.json');
const flight16 = require('../data/missions/flight-16.json');
const news = require('../data/news.json');

const root = path.join(__dirname, '..');
const LIFTOFF = '2026-12-21T21:13:56Z';

function walk(dir, out) {
  fs.readdirSync(dir).forEach(function (name) {
    if (name === 'node_modules' || name === '.git') return;
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.(js|html|css|json|md|webmanifest)$/.test(name)) out.push(p);
  });
  return out;
}

test('source does not hardcode a Central time zone', function () {
  const zoneName = ['America', 'Chicago'].join('/');
  const zoneUrl = ['America', 'Chicago'].join('%2F');
  const words = ['Central', 'Time'].join(' ');
  const std = 'CS' + 'T';
  const dst = 'CD' + 'T';
  const re = new RegExp([zoneName, zoneUrl, words, '\\b' + std + '\\b', '\\b' + dst + '\\b', 'time' + 'Zone' + '\\s*:'].join('|'));
  const bad = walk(root, []).filter(function (file) { return re.test(fs.readFileSync(file, 'utf8')); });
  assert.deepEqual(bad.map(function (file) { return path.relative(root, file); }), []);
});

test('mission and news clock phrases keep the UTC instant', function () {
  assert.equal(Date.parse(flight15.net) + flight15.shipCatchOffsetSec * 1000, Date.parse('2026-11-14T21:19:34Z'));
  assert.match(flight15.outcome, /\{at:2026-11-14T21:19:34Z\}/);
  assert.match(flight15.catchNote, /\{at:2026-11-14T21:19:34Z\}/);
  assert.ok(flight15.events.some(function (e) { return e.id === 'scatch' && /\{at:2026-11-14T21:19:34Z\}/.test(e.see); }));

  assert.equal(Date.parse(flight16.net) + flight16.shipCatchOffsetSec * 1000, Date.parse('2026-12-22T19:46:05Z'));
  assert.match(flight16.outcome, /\{at:2026-12-22T19:46:05Z\}/);
  assert.match(flight16.catchNote, /\{at:2026-12-22T19:46:05Z\}/);
  assert.match(flight16.sources.spacexPost.name, /\{at:2026-12-21T21:00:00Z\}/);

  const liftoff = news.items.find(function (n) { return n.title === 'Starship Flight 16 lifts off from Starbase'; });
  assert.match(liftoff.summary, /\{at:2026-12-21T21:13:56Z\}/);
  assert.equal(Date.parse('2026-12-21T21:13:56Z'), Date.parse(flight16.net));
});

test('a wall-clock string that is not a time does not become an instant', function () {
  assert.equal(Number.isNaN(G.wallToUtc('')), true);
  assert.equal(Number.isNaN(G.wallToUtc('tomorrow')), true);
  assert.equal(G.expandLocalTimes('still {at:not-a-time} here'), 'still  here');
  assert.equal(G.localTime(NaN, true), '—');
  assert.equal(G.localDay(NaN), '—');
  assert.equal(G.localAbbrev(NaN), '');
});

function inZone(tz) {
  const chicago = ['America', 'Chicago'].join('/');
  const zoneKey = 'time' + 'Zone';
  const script = `
    const G = require(${JSON.stringify(path.join(root, 'js/geo.js'))});
    const ms = Date.parse(${JSON.stringify(LIFTOFF)});
    const date = new Date(ms);
    const zoneKey = ${JSON.stringify(zoneKey)};
    const opts = { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' };
    const shortOpts = { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
    const dayOpts = { weekday: 'short', month: 'short', day: 'numeric' };
    const chicagoOpts = Object.assign({}, opts);
    chicagoOpts[zoneKey] = ${JSON.stringify(chicago)};
    function abbrev(options) {
      const parts = new Intl.DateTimeFormat(undefined, options).formatToParts(date);
      for (let i = 0; i < parts.length; i++) if (parts[i].type === 'timeZoneName') return parts[i].value;
      return '';
    }
    const sunset = G.sunsetNear(date, 25.996603, -97.158251);
    const chicagoAbbrevOpts = { hour: 'numeric', timeZoneName: 'short' };
    chicagoAbbrevOpts[zoneKey] = ${JSON.stringify(chicago)};
    process.stdout.write(JSON.stringify({
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      time: G.localTime(ms, true),
      shortTime: G.localTime(ms, false),
      day: G.localDay(ms),
      abbr: G.localAbbrev(ms),
      expected: new Intl.DateTimeFormat(undefined, opts).format(date),
      expectedShort: new Intl.DateTimeFormat(undefined, shortOpts).format(date),
      expectedDay: new Intl.DateTimeFormat(undefined, dayOpts).format(date),
      chicagoTime: new Intl.DateTimeFormat(undefined, chicagoOpts).format(date),
      abbrExpected: abbrev({ hour: 'numeric', timeZoneName: 'short' }),
      chicagoAbbr: abbrev(chicagoAbbrevOpts),
      wall: G.utcToWall(ms),
      round: G.wallToUtc(G.utcToWall(ms)),
      direct: G.wallToUtc(${JSON.stringify('2026-12-21T16:13:56')}),
      expanded: G.expandLocalTimes('liftoff at {at:${LIFTOFF}}'),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
      dayNum: date.getDate(),
      sunset: sunset ? sunset.getTime() : null
    }));
  `;
  const res = spawnSync(process.execPath, ['-e', script], {
    env: Object.assign({}, process.env, { TZ: tz }),
    encoding: 'utf8'
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  return JSON.parse(res.stdout);
}

test('formatting follows the runtime timezone and does not shift the instant', function () {
  const ny = inZone('America/New_York');
  assert.equal(ny.tz, 'America/New_York');
  assert.equal(ny.hour, 16);
  assert.equal(ny.minute, 13);
  assert.equal(ny.second, 56);
  assert.equal(ny.dayNum, 21);
  assert.equal(ny.time, ny.expected);
  assert.equal(ny.shortTime, ny.expectedShort);
  assert.equal(ny.day, ny.expectedDay);
  assert.equal(ny.abbr, ny.abbrExpected);
  assert.ok(ny.abbr);
  assert.notEqual(ny.time, ny.chicagoTime);
  assert.notEqual(ny.abbr, ny.chicagoAbbr);
  assert.equal(ny.wall, '2026-12-21T16:13:56');
  assert.equal(ny.round, Date.parse(LIFTOFF));
  assert.equal(ny.direct, Date.parse(LIFTOFF));
  assert.ok(ny.expanded.includes(ny.abbr));
  assert.equal(ny.expanded.includes(ny.chicagoAbbr), false);
  assert.ok(ny.sunset > Date.parse('2026-12-21T22:30:00Z'));
  assert.ok(ny.sunset < Date.parse('2026-12-22T01:30:00Z'));

  const la = inZone('America/Los_Angeles');
  assert.equal(la.tz, 'America/Los_Angeles');
  assert.equal(la.hour, 13);
  assert.equal(la.minute, 13);
  assert.equal(la.second, 56);
  assert.equal(la.time, la.expected);
  assert.notEqual(la.time, la.chicagoTime);
  assert.notEqual(la.abbr, la.chicagoAbbr);
  assert.equal(la.wall, '2026-12-21T13:13:56');
  assert.equal(la.round, Date.parse(LIFTOFF));
  assert.equal(la.sunset, ny.sunset);

  const tokyo = inZone('Asia/Tokyo');
  assert.equal(tokyo.tz, 'Asia/Tokyo');
  assert.equal(tokyo.hour, 6);
  assert.equal(tokyo.dayNum, 22);
  assert.equal(tokyo.time, tokyo.expected);
  assert.notEqual(tokyo.time, tokyo.chicagoTime);
  assert.equal(tokyo.wall, '2026-12-22T06:13:56');
  assert.equal(tokyo.round, Date.parse(LIFTOFF));
  assert.equal(tokyo.sunset, ny.sunset);
});
