import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNewsEventKey,
  matchNewsAlertItem,
  matchSignalAlertTrigger,
} from './eventAlertMatcher';
import { PreMarketNewsItem } from '../types/premarketNews';

function makeNewsItem(overrides: Partial<PreMarketNewsItem>): PreMarketNewsItem {
  const now = Date.now();
  return {
    id: 'item-1',
    symbol: 'NVDA',
    companyName: 'NVIDIA',
    sector: 'Technology',
    title: 'NVDA announces new AI chip partnership',
    summary: 'Multi-year enterprise expansion deal.',
    publisher: 'Reuters',
    sourceFeed: 'Yahoo News',
    link: 'https://example.com/news',
    publishedMs: now,
    publishedAtEt: '2026-12-26 10:00:00 ET',
    etTimeOnly: '10:00:00',
    session: 'REGULAR_HOURS',
    releasedBeforeOpen: false,
    catalystType: 'CONTRACT / PRODUCT',
    sentiment: 'BULLISH',
    catalystScore: 72,
    price: 140,
    preMarketPrice: null,
    preMarketChangePct: null,
    preMarketVolume: null,
    ...overrides,
  };
}

test('matchNewsAlertItem filters bullish vs bearish news, catalyst type, and keyword', () => {
  const now = Date.now();
  const bull = makeNewsItem({
    id: 'b1',
    title: 'NVDA surges after raising guidance on AI chip demand',
    catalystType: 'GUIDANCE',
    sentiment: 'BULLISH',
    publishedMs: now,
  });
  const bear = makeNewsItem({
    id: 'b2',
    title: 'NVDA drops amid export ban investigation concerns',
    catalystType: 'GENERAL',
    sentiment: 'BEARISH',
    publishedMs: now - 10_000,
  });

  const bullRes = matchNewsAlertItem([bull, bear], {
    kind: 'NEWS',
    newsSentiment: 'BULLISH',
    catalystFilter: 'GUIDANCE',
    keyword: 'ai chip',
    createdAt: now - 60_000,
  });
  assert.equal(bullRes.match?.id, 'b1');

  const bearRes = matchNewsAlertItem([bull, bear], {
    kind: 'NEWS',
    newsSentiment: 'BEARISH',
    catalystFilter: 'ALL',
    keyword: 'export ban',
    createdAt: now - 60_000,
  });
  assert.equal(bearRes.match?.id, 'b2');

  const noMatch = matchNewsAlertItem([bull, bear], {
    kind: 'NEWS',
    newsSentiment: 'BEARISH',
    catalystFilter: 'FDA / CLINICAL',
    createdAt: now - 60_000,
  });
  assert.equal(noMatch.match, null);
});

test('matchNewsAlertItem matches quarterly reports/earnings and respects seen IDs + includeRecentNews', () => {
  const now = Date.now();
  const oldEarnings = makeNewsItem({
    id: 'e1',
    title: 'MSFT beats Q4 earnings estimates and raises cloud guidance',
    catalystType: 'EARNINGS',
    sentiment: 'BULLISH',
    publishedMs: now - 2 * 86_400_000,
  });
  const secFiling = makeNewsItem({
    id: 'e2',
    title: 'Form 8-K Item 2.02 quarterly financial results filed',
    sourceFeed: 'SEC EDGAR 8-K',
    catalystType: 'SEC FILING',
    sentiment: 'NEUTRAL',
    publishedMs: now,
  });

  // Old report ignored when includeRecentNews=false
  const freshOnly = matchNewsAlertItem([oldEarnings], {
    kind: 'EARNINGS',
    newsSentiment: 'BULLISH',
    includeRecentNews: false,
    createdAt: now - 60_000,
  });
  assert.equal(freshOnly.match, null);

  // Old report matched when includeRecentNews=true
  const withRecent = matchNewsAlertItem([oldEarnings], {
    kind: 'EARNINGS',
    newsSentiment: 'BULLISH',
    includeRecentNews: true,
    createdAt: now - 60_000,
  });
  assert.equal(withRecent.match?.id, 'e1');

  // Already-seen event is never re-triggered
  const alreadySeen = matchNewsAlertItem([oldEarnings], {
    kind: 'EARNINGS',
    newsSentiment: 'BULLISH',
    includeRecentNews: true,
    seenEventIds: [buildNewsEventKey(oldEarnings)],
    createdAt: now - 60_000,
  });
  assert.equal(alreadySeen.match, null);

  // SEC 8-K Item 2.02 triggers ANY quarterly report alert
  const secHit = matchNewsAlertItem([secFiling], {
    kind: 'EARNINGS',
    newsSentiment: 'ANY',
    includeRecentNews: false,
    createdAt: now - 60_000,
  });
  assert.equal(secHit.match?.id, 'e2');
});

test('matchSignalAlertTrigger fires on transitions and avoids duplicate spam', () => {
  assert.equal(matchSignalAlertTrigger('STRONG BUY', 'STRONG BUY', 'BUY / BULLISH BIAS'), true);
  assert.equal(matchSignalAlertTrigger('STRONG BUY', 'STRONG BUY', 'STRONG BUY'), false);

  assert.equal(matchSignalAlertTrigger('BUY / BULLISH BIAS', 'ANY BUY', 'NEUTRAL / WAIT'), true);
  assert.equal(matchSignalAlertTrigger('STRONG BUY', 'ANY BUY', 'BUY / BULLISH BIAS'), false);

  assert.equal(matchSignalAlertTrigger('SELL / BEARISH BIAS', 'ANY SELL', 'NEUTRAL / WAIT'), true);
  assert.equal(matchSignalAlertTrigger('STRONG SELL', 'STRONG SELL', 'SELL / BEARISH BIAS'), true);

  assert.equal(matchSignalAlertTrigger('STRONG BUY', 'SIGNAL_CHANGE', null), false);
  assert.equal(matchSignalAlertTrigger('STRONG BUY', 'SIGNAL_CHANGE', 'STRONG BUY'), false);
  assert.equal(matchSignalAlertTrigger('SELL / BEARISH BIAS', 'SIGNAL_CHANGE', 'STRONG BUY'), true);
});
