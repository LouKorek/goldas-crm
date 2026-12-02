// National-team eligibility (route /fifa/eligibility): the route and its
// conditions on the facts entered (FIFA Statutes May 2024, RGAS arts 6 to 10).
//
// The check runs in the browser with eligibilityCheck from the shared domain,
// the same engine as Golda's eligibility_check. A player's record gives his
// date of birth and nationalities; everything else is typed here. Nothing is
// saved. The screen never says "eligible" or "not eligible": each condition is
// met, not met or cannot be checked on the facts entered. The conditions,
// notes and sources are the engine's English summaries of FIFA's text and stay
// in English beside their article (dir="ltr").
import React, { useEffect, useMemo, useState } from 'react';
import { eligibilityCheck, israelDate, playerName } from '@goldas/domain';
import { listenCollection, PATHS } from 'lib/db';
import { t } from 'lib/i18n';
import { PageHeader, Field, ChipGroup, CountrySelect, DateInput, NumberInput } from 'components/ui/UI';

const HOWS = ['birth', 'descent', 'naturalisation', 'marriage', 'other'];
const HOW_LABEL = { birth: t('By birth'), descent: t('By descent'), naturalisation: t('By naturalisation'), marriage: t('By marriage'), other: t('Other') };
const STATE = {
  met: { label: t('Met'), bg: 'var(--green-bg)', fg: 'var(--green-ok)' },
  not_met: { label: t('Not met'), bg: 'rgba(240,114,110,0.14)', fg: 'var(--red)' },
  cannot_check: { label: t('Cannot be checked'), bg: 'var(--amber-bg)', fg: 'var(--gold)' },
};
/** The headline, in neutral words: never "eligible". */
const headlineOf = (outcome, article) => (outcome === 'appear_met'
  ? t('On the facts entered, the conditions of {article} appear met.', { article })
  : outcome === 'not_met'
    ? t('On the facts entered, a condition of {article} is not met.', { article })
    : t('On the facts entered, a condition of {article} cannot be checked yet.', { article }));
const EMPTY = { target: '', dateOfBirth: '', nationalities: [], birthplace: '', parentsBirthplaces: [], grandparentsBirthplaces: [], residence: [], matches: [], previousChanges: null, stateless: false, neverGrantedNationality: false, targetAdmittedLater: false, lostNationality: false };
const en = { dir: 'ltr', lang: 'en' };
const pill = (s) => ({ background: s.bg, color: s.fg, borderRadius: 6, padding: '2px 9px', fontSize: 10.5, fontWeight: 600, whiteSpace: 'nowrap' });
const articleOf = (route) => t('art. {n}', { n: String(route || '').replace(/^art/, '') });

/** A list of rows that can be added and removed, each row a small form. */
function Rows({ items, onChange, blank, addLabel, children }) {
  const set = (i, patch) => onChange(items.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {items.map((x, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', background: 'var(--surface-3)', borderRadius: 6, padding: 8 }}>
          {children(x, (patch) => set(i, patch))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(items.filter((_, k) => k !== i))}>{t('Remove')}</button>
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...items, { ...blank }])}>{addLabel}</button>
    </div>
  );
}
const Cell = ({ label, children, width = 150 }) => (
  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5, color: 'var(--text-3)', flex: `1 1 ${width}px`, minWidth: 0 }}>{label}{children}</label>
);
const Check = ({ checked, onChange, children }) => (
  <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, cursor: 'pointer' }}>
    <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 'auto', marginTop: 2 }} />
    <span>{children}</span>
  </label>
);

export default function Eligibility() {
  const [players, setPlayers] = useState([]);
  const [playerId, setPlayerId] = useState('');
  const [f, setF] = useState(EMPTY);
  useEffect(() => listenCollection(PATHS.PLAYERS, setPlayers), []);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  const sorted = useMemo(() => players.map((p) => ({ id: p.id, name: playerName(p) })).filter((p) => p.name).sort((a, b) => a.name.localeCompare(b.name)), [players]);
  // A player's record gives his date of birth and nationalities; how each was obtained is asked.
  const pick = (id) => {
    setPlayerId(id);
    const p = players.find((x) => x.id === id);
    if (!p) { setF(EMPTY); return; }
    setF({ ...EMPTY, dateOfBirth: p.dob || '', nationalities: (p.nationalities || []).filter(Boolean).map((c) => ({ association: c, how: '', since: '' })) });
  };

  const needs = [];
  if (!f.target) needs.push(t('The association he would play for'));
  const noHow = f.nationalities.filter((n) => n.association && !n.how).map((n) => n.association);
  if (noHow.length) needs.push(t('How each nationality was obtained: {list}', { list: noHow.join(', ') }));

  const result = useMemo(() => {
    if (needs.length) return null;
    const nat = f.nationalities.filter((n) => n.association).map((n) => ({ association: n.association, how: n.how, ...(n.since ? { since: n.since } : {}) }));
    return eligibilityCheck({
      today: israelDate(new Date()), target: f.target, nationalities: nat,
      ...(f.dateOfBirth ? { dateOfBirth: f.dateOfBirth } : {}),
      ...(f.birthplace ? { birthplace: f.birthplace } : {}),
      ...(f.parentsBirthplaces.length ? { parentsBirthplaces: f.parentsBirthplaces } : {}),
      ...(f.grandparentsBirthplaces.length ? { grandparentsBirthplaces: f.grandparentsBirthplaces } : {}),
      residence: f.residence.filter((r) => r.association && r.from && r.to).map((r) => ({ ...r, ...(r.daysPerYear == null ? { daysPerYear: undefined } : {}) })),
      matches: f.matches.filter((m) => m.association && m.date),
      ...(Number.isInteger(f.previousChanges) ? { previousChanges: f.previousChanges } : {}),
      stateless: f.stateless, neverGrantedNationality: f.neverGrantedNationality, targetAdmittedLater: f.targetAdmittedLater, lostNationality: f.lostNationality,
    });
  }, [f, needs.length]);

  const tone = result ? STATE[result.outcome === 'appear_met' ? 'met' : result.outcome] : null;

  return (
    <div>
      <PageHeader title={t('National-team eligibility')} subtitle={t('The conditions of FIFA\'s eligibility rules on the facts you enter. Nothing here is saved.')} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16, alignItems: 'start' }}>
        <div className="card card-body" style={{ padding: 16 }}>
          <Field label={t('Player')} hint={t('Optional: his date of birth and nationalities are taken from the record.')}>
            <select value={playerId} onChange={(e) => pick(e.target.value)}>
              <option value="">{t('No player, facts only')}</option>
              {sorted.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={t('The association he would play for')} required><CountrySelect single value={f.target} onChange={set('target')} /></Field>
          <Field label={t('Date of birth')}><DateInput value={f.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
          <Field label={t('Nationalities')}>
            <Rows items={f.nationalities} onChange={set('nationalities')} blank={{ association: '', how: '', since: '' }} addLabel={t('Add a nationality')}>
              {(n, up) => (<>
                <Cell label={t('Country')}><CountrySelect single value={n.association} onChange={(v) => up({ association: v })} /></Cell>
                <Cell label={t('How it was obtained')}>
                  <select value={n.how} onChange={(e) => up({ how: e.target.value })}>
                    <option value="">{t('Select...')}</option>
                    {HOWS.map((h) => <option key={h} value={h}>{HOW_LABEL[h]}</option>)}
                  </select>
                </Cell>
                <Cell label={t('Since')} width={120}><DateInput value={n.since} onChange={(v) => up({ since: v })} /></Cell>
              </>)}
            </Rows>
          </Field>
          <Field label={t('Place of birth')}><CountrySelect single value={f.birthplace} onChange={set('birthplace')} /></Field>
          <Field label={t("Parents' places of birth")}><CountrySelect value={f.parentsBirthplaces} onChange={set('parentsBirthplaces')} /></Field>
          <Field label={t("Grandparents' places of birth")}><CountrySelect value={f.grandparentsBirthplaces} onChange={set('grandparentsBirthplaces')} /></Field>
          <Field label={t('Years lived in a country')} hint={t('A year counts with at least 183 days there (art. 6(5)).')}>
            <Rows items={f.residence} onChange={set('residence')} blank={{ association: '', from: '', to: '', daysPerYear: null }} addLabel={t('Add a period')}>
              {(r, up) => (<>
                <Cell label={t('Country')}><CountrySelect single value={r.association} onChange={(v) => up({ association: v })} /></Cell>
                <Cell label={t('From')} width={120}><DateInput value={r.from} onChange={(v) => up({ from: v })} /></Cell>
                <Cell label={t('To')} width={120}><DateInput value={r.to} onChange={(v) => up({ to: v })} /></Cell>
                <Cell label={t('Days a year')} width={90}><NumberInput value={r.daysPerYear} onChange={(v) => up({ daysPerYear: v })} /></Cell>
              </>)}
            </Rows>
          </Field>
          <Field label={t('National-team matches')} hint={t('Leave empty only if he never played for a national team.')}>
            <Rows items={f.matches} onChange={set('matches')} blank={{ association: '', level: 'youth', official: true, date: '', competition: '', finalTournament: false }} addLabel={t('Add a match')}>
              {(m, up) => (<>
                <Cell label={t('National team')}><CountrySelect single value={m.association} onChange={(v) => up({ association: v })} /></Cell>
                <Cell label={t('Level')} width={170}><ChipGroup options={['youth', 'A']} labels={[t('Youth'), t('"A" (senior)')]} value={m.level} onChange={(v) => up({ level: v })} required /></Cell>
                <Cell label={t('Date')} width={120}><DateInput value={m.date} onChange={(v) => up({ date: v })} /></Cell>
                <Cell label={t('Competition')}><input value={m.competition} onChange={(e) => up({ competition: e.target.value })} /></Cell>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: '1 1 200px' }}>
                  <Check checked={m.official} onChange={(v) => up({ official: v })}>{t('Official match (not a friendly)')}</Check>
                  {m.level === 'A' && <Check checked={m.finalTournament} onChange={(v) => up({ finalTournament: v })}>{t('At a World Cup or confederation final tournament')}</Check>}
                </div>
              </>)}
            </Rows>
          </Field>
          <Field label={t('Earlier changes of association')}><NumberInput value={f.previousChanges} onChange={set('previousChanges')} /></Field>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Check checked={f.stateless} onChange={set('stateless')}>{t('He holds no nationality')}</Check>
            <Check checked={f.neverGrantedNationality} onChange={set('neverGrantedNationality')}>{t('Under the law where he lives, he will never be granted its nationality')}</Check>
            <Check checked={f.targetAdmittedLater} onChange={set('targetAdmittedLater')}>{t('The association was admitted to FIFA after his first official match')}</Check>
            <Check checked={f.lostNationality} onChange={set('lostNationality')}>{t('He lost the nationality of his current association against his will')}</Check>
          </div>
        </div>

        <div className="card card-body" style={{ padding: 16, borderInlineStart: tone ? `3px solid ${tone.fg}` : undefined }}>
          {!result ? (
            <div>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>{t('To check, fill in:')}</div>
              <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13, color: 'var(--text-2)' }}>{needs.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{result.route ? headlineOf(result.outcome, articleOf(result.route)) : t('No route applies on the facts entered.')}</div>
                {result.tribunalRequest && <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 6 }}>{t('This route includes a request to the FIFA Football Tribunal, submitted through the association.')}</div>}
                {result.tiedTo && <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 6 }}>{t('Tied to {name} by an official match.', { name: result.tiedTo })}</div>}
              </div>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>{t('Conditions')}</div>
                {result.conditions.map((c) => (
                  <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '8px 0', borderTop: '1px solid var(--border)' }}>
                    <span style={pill(STATE[c.state])}>{STATE[c.state].label}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div {...en} style={{ fontSize: 13, textAlign: 'start' }}><b>{c.article ? `art. ${c.article}` : ''}</b> {c.text}</div>
                      {c.missing && <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>{t('Missing')}: <span {...en}>{c.missing}</span></div>}
                    </div>
                  </div>
                ))}
              </div>
              {[[t('Notes'), result.notes], [t('Assumptions'), result.assumptions]].filter(([, list]) => list.length).map(([title, list]) => (
                <div key={title}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>{title}</div>
                  <ul {...en} style={{ margin: 0, paddingInlineStart: 18, fontSize: 12.5, color: 'var(--text-2)', textAlign: 'start' }}>{list.map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
              ))}
              <div>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>{t('Sources')}</div>
                {result.sources.map((s, i) => (
                  <div key={i} style={{ fontSize: 12.5, padding: '4px 0' }}>
                    <a {...en} href={s.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold)' }}>{s.document}, {s.edition}, {s.article}</a>
                    {s.status === 'guidance' && <span style={{ color: 'var(--text-3)' }}> · {t("FIFA's commentary, not the regulation")}</span>}
                    {s.status === 'unverified' && <span style={{ color: 'var(--amber)' }}> · {t('Not yet checked against the PDF')}</span>}
                  </div>
                ))}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-3)', borderTop: '1px solid var(--border)', paddingTop: 10 }}>{t('This is a pointer to the rule, not a legal ruling. Check with a lawyer.')}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
