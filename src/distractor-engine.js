const VIET_CLASSIFIERS = [
  'con', 'qua', 'trai', 'cai', 'chiec', 'mon', 'cay', 'bong', 'cu', 'vien',
  'hat', 'bo', 'to', 'ngoi', 'toa', 'cuon', 'quyen', 'bai', 'ban', 'loai',
  'nguoi', 'nha', 'phong', 'chieu', 'ngay', 'thang', 'nam', 'mua', 'mau',
];

const VIET_MODIFIER_PREFIXES = [
  'dang', 'da', 'se', 'di', 'bi', 'duoc', 'su', 'viec', 'tinh trang',
  'trang thai', 'cam thay', 'tro nen', 'co ve', 'rat', 'hoi', 'hay',
];

const ENGLISH_STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'be', 'is', 'are', 'am', 'of', 'in', 'on', 'at',
  'for', 'with', 'up', 'out', 'down', 'into', 'onto', 'by', 'from', 'about',
  'go', 'get', 'have', 'take', 'make', 'do', 'feel', 'fall',
]);

const ENGLISH_MORPH_SUFFIXES = [
  'tion', 'sion', 'ment', 'ness', 'able', 'ible', 'less', 'ful',
  'ing', 'ous', 'ive', 'ist', 'ity', 'ed', 'er', 'or', 'ly', 'al', 'ic',
];

const ENGLISH_SYNONYM_GROUPS = [
  ['sleep', 'asleep', 'go to sleep', 'go to bed', 'fall asleep', 'sleepy', 'nap', 'take a nap', 'doze', 'slumber', 'bedtime', 'drowsy'],
  ['wake', 'wake up', 'awake', 'get up', 'arise'],
  ['big', 'large', 'huge', 'enormous', 'giant', 'massive', 'immense', 'gigantic'],
  ['small', 'little', 'tiny', 'mini', 'miniature', 'petite'],
  ['happy', 'glad', 'joyful', 'cheerful', 'delighted', 'pleased', 'merry', 'excited', 'joyous'],
  ['sad', 'unhappy', 'upset', 'gloomy', 'depressed', 'miserable', 'sorrowful'],
  ['angry', 'mad', 'furious', 'annoyed', 'irritated', 'cross', 'upset'],
  ['scared', 'afraid', 'frightened', 'terrified', 'fearful', 'nervous'],
  ['tired', 'exhausted', 'weary', 'fatigued', 'worn out'],
  ['fast', 'quick', 'rapid', 'speedy', 'swift', 'brisk'],
  ['slow', 'sluggish', 'unhurried', 'gradual'],
  ['smart', 'clever', 'intelligent', 'bright', 'brilliant', 'wise'],
  ['dumb', 'stupid', 'silly', 'foolish'],
  ['start', 'begin', 'commence', 'launch', 'initiate'],
  ['finish', 'end', 'complete', 'done', 'conclude', 'over'],
  ['stop', 'halt', 'cease', 'quit', 'pause'],
  ['look', 'see', 'watch', 'view', 'observe', 'stare', 'glance', 'gaze'],
  ['speak', 'talk', 'say', 'tell', 'chat', 'converse', 'utter'],
  ['listen', 'hear'],
  ['walk', 'stroll', 'hike', 'march', 'wander', 'stride'],
  ['run', 'jog', 'sprint', 'dash', 'race', 'rush'],
  ['jump', 'leap', 'hop', 'bounce', 'skip'],
  ['eat', 'dine', 'have a meal', 'consume', 'feast', 'munch'],
  ['drink', 'sip', 'beverage', 'gulp'],
  ['hungry', 'starving', 'famished'],
  ['delicious', 'tasty', 'yummy', 'flavorful', 'appetizing'],
  ['pasta', 'spaghetti', 'noodles', 'macaroni'],
  ['house', 'home', 'residence', 'dwelling', 'cottage'],
  ['apartment', 'flat', 'condo'],
  ['road', 'street', 'way', 'path', 'avenue', 'lane', 'highway'],
  ['car', 'automobile', 'vehicle', 'auto'],
  ['bike', 'bicycle', 'cycle'],
  ['boat', 'ship', 'vessel', 'yacht'],
  ['kid', 'child', 'children', 'toddler', 'youngster'],
  ['baby', 'infant', 'newborn'],
  ['mom', 'mother', 'mum', 'mommy', 'mama'],
  ['dad', 'father', 'papa', 'daddy', 'pop'],
  ['friend', 'pal', 'buddy', 'mate', 'companion', 'bestie'],
  ['teacher', 'instructor', 'tutor', 'educator', 'professor'],
  ['student', 'pupil', 'learner', 'scholar'],
  ['job', 'work', 'career', 'occupation', 'profession', 'employment'],
  ['buy', 'purchase', 'shop', 'acquire'],
  ['sell', 'vend', 'trade'],
  ['shop', 'store', 'market', 'boutique'],
  ['help', 'assist', 'aid', 'support'],
  ['make', 'create', 'build', 'produce', 'construct', 'craft'],
  ['fix', 'repair', 'mend', 'restore'],
  ['break', 'smash', 'shatter', 'crack', 'damage'],
  ['clean', 'tidy', 'neat', 'spotless', 'pure'],
  ['dirty', 'messy', 'filthy', 'muddy', 'unclean'],
  ['hot', 'warm', 'boiling', 'heated', 'scorching'],
  ['cold', 'chilly', 'freezing', 'cool', 'icy', 'frigid'],
  ['beautiful', 'pretty', 'lovely', 'gorgeous', 'handsome', 'attractive', 'cute', 'charming'],
  ['ugly', 'unattractive', 'hideous'],
  ['good', 'great', 'nice', 'fine', 'wonderful', 'excellent', 'awesome', 'fantastic', 'amazing'],
  ['bad', 'terrible', 'awful', 'horrible', 'poor', 'dreadful'],
  ['easy', 'simple', 'effortless', 'basic'],
  ['hard', 'difficult', 'tough', 'challenging', 'complex', 'tricky'],
  ['rich', 'wealthy', 'affluent'],
  ['poor', 'needy', 'broke'],
  ['old', 'ancient', 'elderly', 'aged', 'antique'],
  ['new', 'modern', 'fresh', 'recent', 'brand new'],
  ['sick', 'ill', 'unwell', 'diseased'],
  ['healthy', 'fit', 'well', 'strong'],
  ['funny', 'hilarious', 'amusing', 'humorous', 'comical'],
  ['quiet', 'silent', 'calm', 'peaceful', 'still', 'tranquil'],
  ['loud', 'noisy', 'boisterous'],
  ['gift', 'present', 'souvenir'],
  ['photo', 'picture', 'image', 'photograph', 'snapshot', 'pic'],
  ['movie', 'film', 'cinema', 'motion picture'],
  ['trip', 'journey', 'travel', 'voyage', 'tour', 'excursion'],
  ['holiday', 'vacation', 'break', 'leave'],
  ['autumn', 'fall'],
  ['pants', 'trousers', 'slacks'],
  ['sweater', 'jumper', 'pullover', 'cardigan'],
  ['sneakers', 'trainers', 'running shoes'],
  ['coat', 'jacket', 'overcoat'],
  ['elevator', 'lift'],
  ['subway', 'underground', 'metro', 'tube'],
  ['garbage', 'trash', 'rubbish', 'waste', 'litter'],
  ['sofa', 'couch', 'settee'],
  ['rug', 'carpet', 'mat'],
  ['cup', 'mug', 'glass', 'tumbler'],
  ['dish', 'plate', 'bowl'],
  ['close', 'shut', 'lock'],
  ['open', 'unlock', 'unfold'],
  ['answer', 'reply', 'respond', 'response'],
  ['ask', 'inquire', 'question', 'query'],
  ['choose', 'pick', 'select', 'decide'],
  ['find', 'discover', 'locate', 'spot'],
  ['keep', 'hold', 'retain', 'preserve', 'save'],
  ['give', 'offer', 'provide', 'present', 'hand'],
  ['get', 'receive', 'obtain', 'gain', 'earn'],
  ['think', 'believe', 'consider', 'suppose', 'ponder'],
  ['know', 'understand', 'realize', 'comprehend', 'grasp'],
  ['love', 'adore', 'like', 'enjoy', 'be fond of'],
  ['hate', 'dislike', 'detest', 'loathe'],
  ['want', 'wish', 'desire', 'need', 'hope'],
  ['activity', 'action', 'exercise', 'task'],
  ['forest', 'woods', 'jungle', 'woodland'],
  ['ocean', 'sea'],
  ['river', 'stream', 'creek', 'brook'],
  ['hill', 'mountain', 'peak'],
  ['rain', 'shower', 'drizzle', 'downpour'],
  ['wind', 'breeze', 'gust', 'gale'],
  ['bright', 'shiny', 'brilliant', 'radiant', 'luminous'],
  ['dark', 'dim', 'gloomy', 'shadowy'],
];

const VIET_SYNONYM_GROUPS = [
  ['ngu', 'di ngu', 'dang ngu', 'ngu say', 'giac ngu', 'ngu gat', 'buon ngu', 'ngu trua', 'chim vao giac ngu'],
  ['thuc day', 'tinh day', 'thuc giac', 'ngu day'],
  ['to', 'lon', 'khong lo', 'to lon'],
  ['nho', 'be', 'ti hon', 'nho be', 'nho xiu'],
  ['vui', 'vui ve', 'hanh phuc', 'phan khoi', 'mung'],
  ['buon', 'buon ba', 'u sau', 'chan nan'],
  ['gian', 'tuc gian', 'noi gian', 'buc minh', 'cau'],
  ['so', 'so hai', 'hoang so', 'lo so'],
  ['met', 'met moi', 'kiet suc'],
  ['nhanh', 'nhanh chong', 'mau le', 'toc do'],
  ['cham', 'cham chap', 'tu tu'],
  ['thong minh', 'lanh loi', 'sang da', 'gioi giang'],
  ['bat dau', 'khoi dau', 'mo dau'],
  ['ket thuc', 'hoan thanh', 'xong', 'cham dut'],
  ['nhin', 'xem', 'ngam', 'quan sat', 'thay'],
  ['noi', 'noi chuyen', 'tro chuyen', 'ke', 'phat bieu'],
  ['chay', 'chay bo', 'chay nhanh'],
  ['dep', 'xinh', 'xinh dep', 'dep trai', 'de thuong', 'cuon hut'],
  ['tot', 'tuyet voi', 'xuat sac', 'hay', 'gioi'],
  ['xau', 'te', 'toi te', 'kinh khung'],
  ['de', 'de dang', 'don gian'],
  ['kho', 'kho khan', 'phuc tap', 'thu thach'],
  ['nong', 'am', 'am ap', 'nong nuc'],
  ['lanh', 'mat', 'mat me', 'ret', 'lanh leo'],
  ['sach', 'sach se', 'gon gang', 'ngan nap'],
  ['ban', 'do', 'bua bon', 'ban thiu'],
  ['mua', 'sam', 'mua sam'],
  ['giup', 'giup do', 'ho tro'],
  ['sua', 'sua chua'],
  ['qua', 'mon qua', 'qua tang'],
  ['anh', 'buc anh', 'hinh anh', 'buc hinh', 'tam anh'],
  ['phim', 'bo phim', 'dien anh'],
  ['ky nghi', 'nghi le', 'du lich'],
  ['cua hang', 'tiem', 'shop'],
  ['nha', 'ngoi nha', 'can nha', 'to am'],
  ['can ho', 'chung cu'],
  ['mi y', 'spaghetti', 'mi ong', 'nui'],
];

export function normalizeEnglish(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9'\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeVietnamese(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s,;()/|\-–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildGroupLookup(groups, normalizer) {
  const map = new Map();
  groups.forEach((group, groupIndex) => {
    group.forEach((entry) => {
      const key = normalizer(entry);
      if (!key) return;
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(groupIndex);
    });
  });
  return map;
}

const ENGLISH_SYNONYM_MAP = buildGroupLookup(ENGLISH_SYNONYM_GROUPS, normalizeEnglish);
const VIET_SYNONYM_MAP = buildGroupLookup(VIET_SYNONYM_GROUPS, (s) => normalizeVietnamese(s).replace(/[,;()/|\-–]/g, ' ').replace(/\s+/g, ' ').trim());

function stemEnglishToken(token) {
  let t = token.replace(/^'+|'+$/g, '');
  if (t.length >= 5 && t.startsWith('a') && !t.startsWith('an')) {
    // Handles asleep -> sleep, awake -> wake, alive -> live
    const stripped = t.slice(1);
    if (stripped.length >= 4 && ['sleep', 'wake', 'live', 'lone', 'loud', 'float', 'shore', 'head', 'side', 'round'].includes(stripped)) {
      return stripped;
    }
  }
  if (t.length >= 6 && t.endsWith('ies')) return `${t.slice(0, -3)}y`;
  if (t.length >= 6 && t.endsWith('ing')) {
    const base = t.slice(0, -3);
    if (base.length >= 3 && base.at(-1) === base.at(-2)) return base.slice(0, -1);
    return base;
  }
  if (t.length >= 5 && t.endsWith('ed')) {
    const base = t.slice(0, -2);
    if (base.length >= 3 && base.at(-1) === base.at(-2)) return base.slice(0, -1);
    return base;
  }
  if (t.length >= 5 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length >= 4 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  if (t.length >= 5 && t.endsWith('ly')) return t.slice(0, -2);
  if (t.length >= 5 && t.endsWith('y') && t.slice(0, -1).length >= 4 && ['sleep', 'anger', 'hung', 'thirst', 'rain', 'wind', 'cloud', 'sunn', 'funn', 'happ', 'dirt', 'mess', 'nois', 'chilly'].some((r) => t.startsWith(r))) {
    const base = t.slice(0, -1);
    return base.at(-1) === base.at(-2) ? base.slice(0, -1) : base;
  }
  return t;
}

function getEnglishContentStems(raw) {
  const norm = normalizeEnglish(raw);
  if (!norm) return new Set();
  const words = norm.split(/[\s-]+/).filter(Boolean);
  const stems = new Set();
  for (const w of words) {
    if (ENGLISH_STOP_WORDS.has(w)) continue;
    const stem = stemEnglishToken(w);
    if (stem.length >= 3) stems.add(stem);
  }
  if (!stems.size && words.length) {
    words.forEach((w) => {
      if (w.length >= 2) stems.add(stemEnglishToken(w));
    });
  }
  return stems;
}

function stripVietnameseModifiers(segment) {
  let s = segment.trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const prefix of VIET_MODIFIER_PREFIXES) {
      if (s.startsWith(`${prefix} `) && s.length > prefix.length + 2) {
        s = s.slice(prefix.length + 1).trim();
        changed = true;
      }
    }
  }
  return s;
}

function getVietnameseSegments(raw) {
  const norm = normalizeVietnamese(raw);
  if (!norm) return { full: [], cores: [], classifier: '' };
  const parts = norm
    .split(/[,;()/|–]| - /)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const full = [];
  const cores = [];
  let classifier = '';

  for (const part of parts) {
    full.push(part);
    const words = part.split(' ').filter(Boolean);
    if (!classifier && words.length >= 2 && VIET_CLASSIFIERS.includes(words[0])) {
      classifier = words[0];
    }
    const stripped = stripVietnameseModifiers(part);
    if (stripped) cores.push(stripped);
  }
  return {
    full: [...new Set(full)],
    cores: [...new Set(cores)],
    classifier,
  };
}

function setsIntersect(a, b) {
  if (!a || !b || !a.size || !b.size) return false;
  for (const item of a) {
    if (b.has(item)) return true;
  }
  return false;
}

function getEnglishSynonymGroupIds(raw) {
  const norm = normalizeEnglish(raw);
  const ids = new Set();
  if (!norm) return ids;
  const direct = ENGLISH_SYNONYM_MAP.get(norm);
  if (direct) direct.forEach((id) => ids.add(id));

  // Check without leading "to " / "a " / "an " / "the "
  const trimmed = norm.replace(/^(to|a|an|the)\s+/, '');
  const trimmedHit = ENGLISH_SYNONYM_MAP.get(trimmed);
  if (trimmedHit) trimmedHit.forEach((id) => ids.add(id));

  // Check individual content stems for single-word or phrasal synonym matches
  for (const stem of getEnglishContentStems(norm)) {
    const hit = ENGLISH_SYNONYM_MAP.get(stem);
    if (hit) hit.forEach((id) => ids.add(id));
  }
  return ids;
}

function getVietSynonymGroupIds(raw) {
  const segs = getVietnameseSegments(raw);
  const ids = new Set();
  for (const seg of [...segs.full, ...segs.cores]) {
    const hit = VIET_SYNONYM_MAP.get(seg);
    if (hit) hit.forEach((id) => ids.add(id));
  }
  return ids;
}

export function areWordsConflicting(a, b) {
  const enA = normalizeEnglish(a?.english);
  const enB = normalizeEnglish(b?.english);
  const viA = normalizeVietnamese(a?.vietnamese);
  const viB = normalizeVietnamese(b?.vietnamese);

  // 1. Exact text match in either language
  if (enA && enB && enA === enB) return true;
  if (viA && viB && viA === viB) return true;

  // 2. Curated English synonym group collision (e.g., sleep / asleep / go to bed / go to sleep)
  if (enA && enB) {
    if (setsIntersect(getEnglishSynonymGroupIds(enA), getEnglishSynonymGroupIds(enB))) {
      return true;
    }
    // 3. Shared English content stem (e.g., sleep / sleeping / asleep / go to sleep)
    const stemsA = getEnglishContentStems(enA);
    const stemsB = getEnglishContentStems(enB);
    if (setsIntersect(stemsA, stemsB)) {
      return true;
    }
    // 4. Whole-root containment for roots >= 5 chars (e.g., "sleep" inside "oversleep", "happy" inside "unhappy")
    for (const sa of stemsA) {
      if (sa.length < 5) continue;
      for (const sb of stemsB) {
        if (sb.length < 5) continue;
        if (sa.includes(sb) || sb.includes(sa)) return true;
      }
    }
  }

  // 5. Vietnamese meaning segment / core overlap (blocks "ngủ", "đang ngủ", "đi ngủ" from co-occurring)
  if (viA && viB) {
    if (setsIntersect(getVietSynonymGroupIds(viA), getVietSynonymGroupIds(viB))) {
      return true;
    }
    const segA = getVietnameseSegments(a?.vietnamese);
    const segB = getVietnameseSegments(b?.vietnamese);
    const coreSetA = new Set([...segA.full, ...segA.cores]);
    const coreSetB = new Set([...segB.full, ...segB.cores]);
    if (setsIntersect(coreSetA, coreSetB)) {
      return true;
    }
  }

  return false;
}

function detectMorphSuffix(normalizedEnglish) {
  const lastWord = normalizedEnglish.split(' ').at(-1) || '';
  if (lastWord.length < 5) return '';
  for (const suffix of ENGLISH_MORPH_SUFFIXES) {
    if (lastWord.endsWith(suffix)) return suffix;
  }
  return '';
}

function deterministicNoise(seed, key) {
  let h = (Number(seed) || 0) * 2654435761;
  const s = String(key ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

function scoreDistractorPlausibility(target, candidate, options = {}) {
  const {
    direction = 'vi-to-en',
    inBatch = false,
    usageCount = 0,
    seed = 0,
    questionIndex = 0,
  } = options;

  let score = 0;

  // Strongly prefer words from the active lesson batch (same topic)
  if (inBatch) score += 42;

  const targetAns = direction === 'vi-to-en' ? normalizeEnglish(target.english) : normalizeVietnamese(target.vietnamese);
  const candAns = direction === 'vi-to-en' ? normalizeEnglish(candidate.english) : normalizeVietnamese(candidate.vietnamese);

  const targetWords = targetAns.split(' ').filter(Boolean);
  const candWords = candAns.split(' ').filter(Boolean);

  // Structural match: single word vs multi-word phrase
  const targetIsPhrase = targetWords.length > 1;
  const candIsPhrase = candWords.length > 1;
  if (targetIsPhrase === candIsPhrase) {
    score += 24;
    if (targetIsPhrase && targetWords.length === candWords.length) score += 8;
    if (targetIsPhrase && targetWords[0] === candWords[0]) score += 10;
  }

  // Length similarity
  const lenDiff = Math.abs(targetAns.length - candAns.length);
  score += Math.max(0, 14 - lenDiff * 2);

  // First-letter & morphological suffix match (for English answers)
  if (targetAns && candAns && targetAns[0] === candAns[0]) {
    score += 10;
  }
  if (direction === 'vi-to-en') {
    const sufT = detectMorphSuffix(targetAns);
    const sufC = detectMorphSuffix(candAns);
    if (sufT && sufT === sufC) {
      score += 15;
    } else if (targetAns.at(-1) === candAns.at(-1)) {
      score += 4;
    }
  }

  // Same Vietnamese classifier (e.g., "quả" for fruits, "con" for animals) boosts domain plausibility
  const clsT = getVietnameseSegments(target.vietnamese).classifier;
  const clsC = getVietnameseSegments(candidate.vietnamese).classifier;
  if (clsT && clsT === clsC) {
    score += 14;
  }

  // Penalize overused distractors so questions stay fresh across the quiz
  score -= usageCount * 18;

  // Deterministic seeded tie-breaker (supports regenerating alternative plausible sets)
  score += deterministicNoise(seed, `${questionIndex}::${targetAns}::${candAns}`) * (seed > 0 ? 18 : 6);

  return score;
}

export function buildAnswerValue(item, direction = 'vi-to-en') {
  return String(direction === 'vi-to-en' ? item?.english : item?.vietnamese).trim();
}

export function buildQuestionValue(item, direction = 'vi-to-en') {
  return String(direction === 'vi-to-en' ? item?.vietnamese : item?.english).trim();
}

function dedupeCandidateItems(items, direction) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const en = String(item?.english ?? '').trim();
    const vi = String(item?.vietnamese ?? '').trim();
    if (!en || !vi) continue;
    const ansKey = direction === 'vi-to-en' ? normalizeEnglish(en) : normalizeVietnamese(vi);
    if (!ansKey || seen.has(ansKey)) continue;
    seen.add(ansKey);
    out.push({ english: en, vietnamese: vi, inBatch: Boolean(item.inBatch) });
  }
  return out;
}

export function selectDistractorsForBatch(rows, options = {}) {
  const {
    library = [],
    direction = 'vi-to-en',
    seed = 0,
    overrides = {},
  } = options;

  const batchPool = (Array.isArray(rows) ? rows : []).map((r) => ({
    english: String(r?.english ?? '').trim(),
    vietnamese: String(r?.vietnamese ?? '').trim(),
    inBatch: true,
  }));

  const libraryPool = (Array.isArray(library) ? library : []).map((r) => ({
    english: String(r?.english ?? '').trim(),
    vietnamese: String(r?.vietnamese ?? '').trim(),
    inBatch: false,
  }));

  const combinedCandidates = dedupeCandidateItems([...batchPool, ...libraryPool], direction);
  const usageCounts = new Map();

  return (Array.isArray(rows) ? rows : []).map((row, index) => {
    const target = {
      english: String(row?.english ?? '').trim(),
      vietnamese: String(row?.vietnamese ?? '').trim(),
    };
    const rowKey = String(row?.rowKey || row?.selectedId || `${index}:${normalizeEnglish(target.english)}::${normalizeVietnamese(target.vietnamese)}`);
    const correctAnswer = buildAnswerValue(target, direction);
    const correctKey = direction === 'vi-to-en' ? normalizeEnglish(correctAnswer) : normalizeVietnamese(correctAnswer);

    // Filter out all synonyms, root-overlaps, and identical answers
    const safeCandidates = combinedCandidates
      .filter((cand) => !areWordsConflicting(target, cand))
      .map((cand) => {
        const answer = buildAnswerValue(cand, direction);
        const ansKey = direction === 'vi-to-en' ? normalizeEnglish(answer) : normalizeVietnamese(answer);
        const usageCount = usageCounts.get(ansKey) || 0;
        const score = scoreDistractorPlausibility(target, cand, {
          direction,
          inBatch: cand.inBatch,
          usageCount,
          seed,
          questionIndex: index,
        });
        return { ...cand, answer, ansKey, score };
      })
      .sort((a, b) => b.score - a.score);

    // Pick 3 mutually non-conflicting distractors
    const autoPicked = [];
    for (const cand of safeCandidates) {
      if (autoPicked.length >= 3) break;
      const conflictsWithPicked = autoPicked.some((p) => areWordsConflicting(p, cand));
      if (conflictsWithPicked) continue;
      autoPicked.push(cand);
    }

    // Apply any teacher manual overrides cleanly (preserving non-empty valid overrides)
    const manual = Array.isArray(overrides?.[rowKey]) ? overrides[rowKey] : null;
    const finalAnswers = [];
    const usedKeys = new Set([correctKey]);
    let usedLibraryFallback = false;

    for (let slot = 0; slot < 3; slot += 1) {
      const manualVal = manual && typeof manual[slot] === 'string' ? manual[slot].trim() : '';
      const manualKey = direction === 'vi-to-en' ? normalizeEnglish(manualVal) : normalizeVietnamese(manualVal);
      if (manualVal && manualKey && !usedKeys.has(manualKey)) {
        finalAnswers.push(manualVal);
        usedKeys.add(manualKey);
        const matchedCand = safeCandidates.find((c) => c.ansKey === manualKey);
        if (matchedCand && !matchedCand.inBatch) usedLibraryFallback = true;
      } else {
        const fallbackCand = autoPicked[slot] || safeCandidates.find((c) => !usedKeys.has(c.ansKey));
        if (fallbackCand && !usedKeys.has(fallbackCand.ansKey)) {
          finalAnswers.push(fallbackCand.answer);
          usedKeys.add(fallbackCand.ansKey);
          if (!fallbackCand.inBatch) usedLibraryFallback = true;
        }
      }
    }

    // Update usage counts for auto-selected distractors
    finalAnswers.forEach((ans) => {
      const key = direction === 'vi-to-en' ? normalizeEnglish(ans) : normalizeVietnamese(ans);
      if (key) usageCounts.set(key, (usageCounts.get(key) || 0) + 1);
    });

    const warnings = [];
    if (finalAnswers.length < 3) {
      warnings.push(`Chỉ tìm được ${finalAnswers.length}/3 đáp án nhiễu không đồng nghĩa trong danh sách & kho hiện có.`);
    }

    return {
      rowKey,
      question: buildQuestionValue(target, direction),
      correctAnswer,
      wrongAnswers: finalAnswers,
      candidateOptions: safeCandidates.map((c) => ({
        answer: c.answer,
        english: c.english,
        vietnamese: c.vietnamese,
        inBatch: c.inBatch,
      })),
      usedLibraryFallback,
      hasManualOverride: Boolean(manual && manual.some((v) => String(v ?? '').trim())),
      warnings,
    };
  });
}
