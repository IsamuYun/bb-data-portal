import { Document, Image, Page, Polygon, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { ComponentProps } from "react";
import { breakable, ensureFonts, FAMILY } from "@/lib/export/pdf";
import { ETHNICITY_LABEL, type EthnicityTag } from "@/lib/records/ethnicity";
import type { ProfileImages } from "./html";
import type { ProfileModel } from "./model";

/** US Letter, same proportions as docs/template/babiology_family_donor_*.pdf (612 × 792 pt). */
const C = { ink: "#16352d", muted: "#5f7f74", line: "#d6e0dc", panel: "#f1f5f3", panelLine: "#d3ddd8", warm: "#f4f0e7", warmLine: "#e2dccd", bar: "#123d33", zebra: "#eaf1ee", ph: "#eef1ef", star: "#1f4fa3", seal: "#b23a2e" };
const PX = 40; // horizontal padding
const W = 612 - PX * 2;

const s = StyleSheet.create({
  page: { fontFamily: FAMILY, color: C.ink, paddingTop: 0, paddingBottom: 46, paddingHorizontal: PX, fontSize: 9 },
  bar: { position: "absolute", top: 0, left: 0, right: 0, height: 8, backgroundColor: C.bar },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginTop: 24 },
  brand: { fontSize: 15 },
  tag: { fontSize: 7.5, color: C.muted, marginRight: 86, marginBottom: 2 },
  // Ethnicity badges sit in the corner the tag's right margin keeps clear (86 pt wide, above the title rule).
  badges: { position: "absolute", top: 17, right: PX, flexDirection: "row", gap: 7 },
  badge: { alignItems: "center", width: 34 },
  seal: { width: 20, height: 20, borderRadius: 3.5, backgroundColor: C.seal, alignItems: "center", justifyContent: "center" },
  sealT: { fontSize: 7, lineHeight: 1.15, color: "#fff" },
  badgeL: { fontSize: 6.5, color: C.muted, marginTop: 3 },
  h1: { fontSize: 20, marginTop: 6, paddingBottom: 9, borderBottomWidth: 0.75, borderBottomColor: C.line, marginBottom: 10 },
  photos: { flexDirection: "row", justifyContent: "space-between" },
  photosFew: { justifyContent: "center", gap: 4 },
  photo: { width: (W - 8) / 3, height: ((W - 8) / 3) * (300 / 290), objectFit: "contain" },
  cap: { fontSize: 6.5, color: C.muted, marginTop: 5, marginBottom: 9 },
  mid: { flexDirection: "row", gap: 14 },
  kids: { width: W * 0.43, backgroundColor: C.panel, borderWidth: 0.75, borderColor: C.panelLine, borderRadius: 6, paddingTop: 22, paddingHorizontal: 6, paddingBottom: 8, alignItems: "center" },
  kidsRow: { flexDirection: "row", gap: 3 },
  kid: { width: (W * 0.43 - 12 - 6) / 3, height: (W * 0.43 - 12 - 6) / 3, objectFit: "contain" },
  kidsCap: { fontSize: 7.5, color: C.muted, marginTop: 16 },
  basics: { flex: 1, flexDirection: "row", flexWrap: "wrap" },
  basic: { width: "50%", paddingRight: 8, marginBottom: 4 },
  bl: { fontSize: 7, color: C.muted, marginBottom: 1 },
  bv: { fontSize: 8.5 },
  sec: { flexDirection: "row", alignItems: "flex-end", marginTop: 11, paddingBottom: 4, borderBottomWidth: 0.75, borderBottomColor: C.line },
  secH: { fontSize: 13, width: 200 },
  secS: { fontSize: 7, color: C.muted, marginBottom: 1.5 },
  card: { backgroundColor: C.panel, borderWidth: 0.75, borderColor: C.panelLine, borderRadius: 6, paddingVertical: 9, paddingHorizontal: 14, marginTop: 9 },
  kv: { flexDirection: "row", marginVertical: 3.5 },
  kvL: { width: 105, fontSize: 8, color: C.muted },
  kvV: { flex: 1, fontSize: 9 },
  para: { fontSize: 9, lineHeight: 1.75, marginTop: 9 },
  carrier: { backgroundColor: C.warm, borderWidth: 0.75, borderColor: C.warmLine, borderRadius: 6, paddingVertical: 11, paddingHorizontal: 16, marginTop: 9 },
  carrierH: { fontSize: 13, marginBottom: 7 },
  cRow: { flexDirection: "row", paddingVertical: 4.5 },
  gene: { width: 150, fontSize: 9 },
  dis: { flex: 1, fontSize: 9 },
  en: { fontSize: 7.5, color: C.muted },
  note: { fontSize: 7, marginTop: 7 },
  alert: { fontSize: 7.5, color: "#a32020" },
  hRow: { flexDirection: "row", marginTop: 8, paddingHorizontal: 8 },
  hL: { width: 100, fontSize: 9 },
  hV: { flex: 1, fontSize: 9, lineHeight: 1.5 },
  fam: { marginTop: 9 },
  fRow: { flexDirection: "row", paddingVertical: 7, paddingHorizontal: 8 },
  fL: { width: 90, fontSize: 8 },
  fV: { flex: 1, fontSize: 8, lineHeight: 1.55 },
  risk: { fontSize: 8, lineHeight: 1.6, marginTop: 10 },
  src: { fontSize: 7, color: C.muted, lineHeight: 1.5, marginTop: 12 },
  empty: { fontSize: 8.5, color: C.muted, marginTop: 9 },
  // Variants for a page with more text than the template (ProfileModel.dense).
  // Frames shrink uniformly (the photo inside is always shown whole): 95% dense, 90% compact.
  photoD: { width: ((W - 8) / 3) * 0.95, height: ((W - 8) / 3) * (300 / 290) * 0.95 },
  paraD: { fontSize: 8.5, lineHeight: 1.55, marginTop: 6 },
  cardD: { paddingVertical: 6, marginTop: 7 },
  kvD: { marginVertical: 2.5 },
  hRowD: { marginTop: 5 },
  fRowD: { paddingVertical: 4 },
  riskD: { lineHeight: 1.45, marginTop: 7 },
  srcD: { marginTop: 8 },
  // Page 2 with a long family history (dense level 2).
  secT: { marginTop: 7 },
  carrierT: { paddingVertical: 7, marginTop: 6 },
  cRowT: { paddingVertical: 2.5 },
  fRowT: { paddingVertical: 2 },
  fTextT: { fontSize: 7.5, lineHeight: 1.35 },
  // Page 1 that still overflows when dense (level 2, chosen only by measuring in renderProfilePdf).
  photoC: { width: ((W - 8) / 3) * 0.9, height: ((W - 8) / 3) * (300 / 290) * 0.9 },
  kidC: { width: ((W * 0.43 - 12 - 6) / 3) * 0.9, height: ((W * 0.43 - 12 - 6) / 3) * 0.9 },
  kidsC: { paddingTop: 10, paddingBottom: 6 },
  kidsCapC: { marginTop: 6 },
  capC: { marginTop: 3, marginBottom: 6 },
  paraC: { fontSize: 8, lineHeight: 1.45, marginTop: 4 },
  cardC: { paddingVertical: 4, marginTop: 5 },
  kvC: { marginVertical: 1.5 },
  // Page 2 that still overflows at level 2 (level 3, chosen only by measuring in renderProfilePdf).
  pageC: { paddingBottom: 36 },
  hRowC: { marginTop: 3 },
  hTextC: { fontSize: 8, lineHeight: 1.35 },
  fTextC: { fontSize: 7, lineHeight: 1.3 },
  riskC: { fontSize: 7.5, lineHeight: 1.35, marginTop: 5 },
  srcC: { marginTop: 5, lineHeight: 1.35 },
  foot: { position: "absolute", left: PX, right: PX, bottom: 20, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: C.muted },
});

type TextStyle = ComponentProps<typeof View>["style"];
// Break CJK text only at the hair spaces breakable() inserts: a hyphenation break would draw a "-" mid-word.
const NO_HYPHEN = 10000;
const T = ({ style, children }: { style: TextStyle; children: string }) => (
  <Text style={style} hyphenationPenalty={NO_HYPHEN}>
    {breakable(children)}
  </Text>
);

/** Frames to draw: the photos there are (centred), or three empty frames when there are none. */
const slots = (n: number) => (n === 0 ? 3 : Math.min(n, 3));
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function Photo({ images, id, style }: { images: ProfileImages; id?: string; style: ComponentProps<typeof View>["style"] & object }) {
  const b = id ? images.get(id) : null;
  // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf images have no alt prop
  return b ? <Image style={style} src={{ data: b, format: "jpg" }} /> : <View style={[style, { backgroundColor: C.ph }]} />;
}

/** Jewish: Star of David. East Asian: a red name seal reading 东亚 (no flag: the tag covers several countries). */
function EthnicityBadge({ tag }: { tag: EthnicityTag }) {
  return (
    <View style={s.badge}>
      {tag === "jewish" ? (
        <Svg width={20} height={20} viewBox="0 0 20 20">
          <Polygon points="10,1.5 17.4,14.3 2.6,14.3" stroke={C.star} strokeWidth={1.3} fill="none" />
          <Polygon points="10,18.5 2.6,5.7 17.4,5.7" stroke={C.star} strokeWidth={1.3} fill="none" />
        </Svg>
      ) : (
        <View style={s.seal}>
          <Text style={s.sealT}>东</Text>
          <Text style={s.sealT}>亚</Text>
        </View>
      )}
      <Text style={s.badgeL}>{ETHNICITY_LABEL[tag]}</Text>
    </View>
  );
}

function Header({ m, title }: { m: ProfileModel; title: string }) {
  return (
    <>
      <View style={s.bar} fixed />
      {m.ethnicity.length ? (
        <View style={s.badges}>
          {m.ethnicity.map((t) => <EthnicityBadge key={t} tag={t} />)}
        </View>
      ) : null}
      <View style={s.top}>
        <Text style={s.brand}>Babiology Family</Text>
        <Text style={s.tag}>DONOR PROFILE / {m.donorNo}</Text>
      </View>
      <T style={s.h1}>{title}</T>
    </>
  );
}

function Section({ zh, en, tight }: { zh: string; en: string; tight?: boolean }) {
  return (
    <View style={[s.sec, tight ? s.secT : {}]} wrap={false}>
      <Text style={s.secH}>{zh}</Text>
      <Text style={s.secS}>{en}</Text>
    </View>
  );
}

function Footer({ m }: { m: ProfileModel }) {
  return (
    <View style={s.foot} fixed>
      <Text>Babiology Family</Text>
      <Text render={({ pageNumber, totalPages }) => `Donor ${m.donorNo} | ${pageNumber} / ${totalPages}`} />
    </View>
  );
}

/**
 * Layout density per sheet. The model's guess (ProfileModel.dense) is only a hint for the HTML version; the PDF
 * measures: page 1 0 normal / 1 dense / 2 compact, page 2 0 normal / 1 dense / 2 tight / 3 compact.
 */
type Dense = { page1: 0 | 1 | 2; page2: 0 | 1 | 2 | 3 };

/** The two-page profile; `only` renders a single page of it, to measure whether that page fits (see renderProfilePdf). */
function ProfileDoc({ m, images, dense, only }: { m: ProfileModel; images: ProfileImages; dense: Dense; only?: 1 | 2 }) {
  const c = m.carriers;
  const d1 = dense.page1 > 0;
  const c1 = dense.page1 > 1;
  const d2 = dense.page2 > 0;
  const t2 = dense.page2 > 1;
  const c2 = dense.page2 > 2;
  return (
    <Document title={`Babiology Family | Donor ${m.donorNo}`} author="Babiology Family">
      {only === 2 ? null : (
      <Page size="LETTER" style={[s.page, c1 ? s.pageC : {}]}>
        <Header m={m} title={`Donor ${m.donorNo}${m.title ? ` / ${m.title}` : ""}`} />
        <View style={slots(m.adultPhotos.length) < 3 || d1 ? [s.photos, s.photosFew] : s.photos}>
          {range(slots(m.adultPhotos.length)).map((i) => (
            <Photo key={i} images={images} id={m.adultPhotos[i]?.id} style={{ ...s.photo, ...(d1 ? s.photoD : {}), ...(c1 ? s.photoC : {}) }} />
          ))}
        </View>
        <Text style={[s.cap, c1 ? s.capC : {}]}>成年照片</Text>
        <View style={s.mid} wrap={false}>
          <View style={[s.kids, c1 ? s.kidsC : {}]}>
            <View style={s.kidsRow}>
              {range(slots(m.childPhotos.length)).map((i) => (
                <Photo key={i} images={images} id={m.childPhotos[i]?.id} style={c1 ? { ...s.kid, ...s.kidC } : s.kid} />
              ))}
            </View>
            <Text style={[s.kidsCap, c1 ? s.kidsCapC : {}]}>童年照片</Text>
          </View>
          <View style={s.basics}>
            {m.basics.map((b) => (
              <View key={b.label} style={s.basic}>
                <Text style={s.bl}>{b.label}</Text>
                <T style={s.bv}>{b.value}</T>
              </View>
            ))}
          </View>
        </View>
        {/* A section with nothing to show is left out whole, heading included: the page never prints a placeholder. */}
        {m.education.length ? <Section zh="教育与职业" en="EDUCATION & WORK" tight={c1} /> : null}
        {m.education.length ? (
          <View style={[s.card, d1 ? s.cardD : {}, c1 ? s.cardC : {}]}>
            {m.education.map((e) => (
              <View key={e.label} style={[s.kv, d1 ? s.kvD : {}, c1 ? s.kvC : {}]}>
                <Text style={s.kvL}>{e.label}</Text>
                <T style={s.kvV}>{e.value}</T>
              </View>
            ))}
          </View>
        ) : null}
        {m.interests.length ? <Section zh="兴趣与个人亮点" en="INTERESTS & PERSONALITY" tight={c1} /> : null}
        {m.interests.map((p, i) => <T key={i} style={[s.para, d1 ? s.paraD : {}, c1 ? s.paraC : {}]}>{p}</T>)}
        <Footer m={m} />
      </Page>
      )}

      {only === 1 ? null : (
      <Page size="LETTER" style={[s.page, c2 ? s.pageC : {}]}>
        <Header m={m} title="健康与遗传资料" />
        {c.heading ? (
        <>
        <Section zh="遗传携带筛查" en="GENETIC CARRIER SCREENING" tight={t2} />
        <View style={[s.carrier, t2 ? s.carrierT : {}]} wrap={false}>
          <T style={s.carrierH}>{c.heading}</T>
          {c.kind === "carrier"
            ? c.items.map((it) => (
                <View key={it.gene + it.variant} style={[s.cRow, t2 ? s.cRowT : {}]}>
                  <Text style={s.gene}>{it.gene}</Text>
                  <Text style={s.dis} hyphenationPenalty={NO_HYPHEN}>
                    {breakable(it.disease)}
                    {it.diseaseEn ? <Text style={s.en}>{breakable(`（${it.diseaseEn}）`)}</Text> : null}
                    {it.status ? <Text style={it.alert ? s.alert : s.en}>{it.alert ? `\n${it.status}` : ` · ${it.status}`}</Text> : null}
                  </Text>
                </View>
              ))
            : null}
          <T style={s.note}>{c.note}</T>
        </View>
        </>
        ) : null}
        {m.personalHealth.length ? <Section zh="个人健康记录" en="PERSONAL HEALTH" tight={t2} /> : null}
        {m.personalHealth.length ? (
          m.personalHealth.map((h) => (
            <View key={h.label} style={[s.hRow, d2 ? s.hRowD : {}, c2 ? s.hRowC : {}]} wrap={false}>
              <T style={[s.hL, c2 ? s.hTextC : {}]}>{h.label}</T>
              <T style={[s.hV, c2 ? s.hTextC : {}]}>{h.text}</T>
            </View>
          ))
        ) : null}
        {m.familyHistory.length ? <Section zh="家族病史摘要" en="FAMILY HISTORY" tight={t2} /> : null}
        {m.familyHistory.length ? (
          <View style={s.fam}>
            {m.familyHistory.map((f, i) => (
              <View key={i} style={[s.fRow, d2 ? s.fRowD : {}, t2 ? s.fRowT : {}, i % 2 === 0 ? { backgroundColor: C.zebra } : {}]} wrap={false}>
                <T style={[s.fL, t2 ? s.fTextT : {}, c2 ? s.fTextC : {}]}>{f.relation}</T>
                <T style={[s.fV, t2 ? s.fTextT : {}, c2 ? s.fTextC : {}]}>{f.text}</T>
              </View>
            ))}
          </View>
        ) : null}
        {m.riskAssessment.map((r, i) => (
          <T key={i} style={[s.risk, d2 ? s.riskD : {}, c2 ? s.riskC : {}]}>{`原报告评估：${r}`}</T>
        ))}
        <T style={[s.src, d2 ? s.srcD : {}, c2 ? s.srcC : {}]}>{m.sources}</T>
        <Footer m={m} />
      </Page>
      )}
    </Document>
  );
}

const pageCount = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

/**
 * Each sheet must stay one page: an overflowing page 1 would push a few lines onto a page of their own (the health
 * sheet always starts a new page) and leave it nearly blank. The character-count guess in the model misses line
 * wraps, so each page is measured instead: the loosest layout that fits wins, the tightest one if none does.
 */
async function fitDensity(m: ProfileModel, images: ProfileImages): Promise<Dense> {
  const fits = async (dense: Dense, only: 1 | 2) => pageCount(Buffer.from(await renderToBuffer(<ProfileDoc m={m} images={images} dense={dense} only={only} />))) <= 1;
  const base: Dense = { page1: 0, page2: 0 };
  let page1: Dense["page1"] = 2;
  for (const level of [0, 1] as const) {
    if (await fits({ ...base, page1: level }, 1)) {
      page1 = level;
      break;
    }
  }
  let page2: Dense["page2"] = 3;
  for (const level of [0, 1, 2] as const) {
    if (await fits({ ...base, page2: level }, 2)) {
      page2 = level;
      break;
    }
  }
  return { page1, page2 };
}

export async function renderProfilePdf(m: ProfileModel, images: ProfileImages): Promise<Buffer> {
  ensureFonts();
  const dense = await fitDensity(m, images);
  return Buffer.from(await renderToBuffer(<ProfileDoc m={m} images={images} dense={dense} />));
}
