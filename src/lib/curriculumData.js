// Official DepEd & ECCD Curriculum Guides & Baseline Real Data
// Municipal Social Welfare and Development Office (MSWDO) - Manolo Fortich, Bukidnon
import { dedupeInFlight, invalidateCache } from './requestGuard.js';

export const preK1Curriculum = [
  {
    quarter: 'Quarter 1',
    quarterNumber: 1,
    suggestedContent: 'Self-Identity',
    theme: 'TELL ME ABOUT YOURSELF',
    month: 'August - October',
    weeks: [
      { week: 'Week 1', subTheme: 'I HAVE A NAME', suggestedActivities: 'Name tags, Name chanting song, Hello circle' },
      { week: 'Week 2 & 3', subTheme: 'I HAVE A BIRTHDAY', suggestedActivities: 'Birthday chart, Age finger counting, Birthday candle art' },
      { week: 'Week 4', subTheme: 'THIS IS WHAT I WEAR', suggestedActivities: 'Clothes sorting, Color matching uniform, Dress up relay' },
      { week: 'Week 5', subTheme: 'I HAVE FEELINGS', suggestedActivities: 'Happy/sad emotion faces, Mirror play, Feelings puppet' },
      { week: 'Week 6', subTheme: 'I CAN DO MANY THINGS', suggestedActivities: 'Action songs, Jumping & clapping, Fine motor fingerplay' },
      { week: 'Week 7 & 8', subTheme: 'I CAN DO MANY THINGS WITH OTHERS', suggestedActivities: 'Partner building blocks, Pass the ball, Group cleanup song' },
      { week: 'Week 9', subTheme: 'I HAVE THINGS I USE FOR SLEEPING AND PLAYING', suggestedActivities: 'Pajama & pillow matching, Toy basket sorting' },
      { week: 'Week 10', subTheme: 'I HAVE THINGS I USE WHEN I STUDY', suggestedActivities: 'Crayon grip practice, Storybook care, Pencil tracing' },
    ],
  },
  {
    quarter: 'Quarter 2',
    quarterNumber: 2,
    suggestedContent: 'Family Interaction',
    theme: 'MY FAMILY AND ME',
    month: 'October - December',
    weeks: [
      { week: 'Week 1 & 2', subTheme: 'FATHER, MOTHER, BROTHER, SISTER', suggestedActivities: 'Family finger puppets, Family tree drawing, Role play' },
      { week: 'Week 3', subTheme: 'GRANDMOTHER, GRANDFATHER,', suggestedActivities: 'Storytelling about Lolo and Lola, Respectful greeting (Mano Po)' },
      { week: 'Week 4', subTheme: 'WE LIVE IN A HOUSE', suggestedActivities: 'Shape houses with cardboard, Rooms of a house flashcards' },
      { week: 'Week 5 & 6', subTheme: 'WHAT DO I EAT?', suggestedActivities: 'Healthy fruits & veggies tasting, Local pineapple discovery' },
      { week: 'Week 7 & 8', subTheme: 'HOW DO MAKE MYSELF CLEAN?', suggestedActivities: '20-second handwashing song, Toothbrushing motions' },
      { week: 'Week 9', subTheme: 'I HAVE THINGS I USE IN EATING', suggestedActivities: 'Plate, spoon, fork matching, Table manner rhymes' },
      { week: 'Week 10', subTheme: 'I HAVE THINGS I USE WHEN I CLEAN MYSELF', suggestedActivities: 'Soap, water, towel demonstration, Self-care checklist' },
    ],
  },
  {
    quarter: 'Quarter 3',
    quarterNumber: 3,
    suggestedContent: 'Interaction with Others and the Surroundings',
    theme: 'MY COMMUNITY',
    month: 'January - March',
    weeks: [
      { week: 'Week 1 & 2', subTheme: 'WE HAVE BEAUTIFUL PLACES IN MY COMMUNITY', suggestedActivities: 'Barangay landmarks tour, Nature park coloring' },
      { week: 'Week 3 & 4', subTheme: 'THERE ARE BEAUTIFUL PLANTS AROUND US', suggestedActivities: 'Leaf rubbing, Seed planting sensory cup, Flower matching' },
      { week: 'Week 5 & 6', subTheme: 'THERE ARE WONDERFUL ANIMALS AROUND US', suggestedActivities: 'Farm animal sounds song, Pet charades, Animal footprint art' },
      { week: 'Week 7', subTheme: 'RESPECT FOR HEROES AND OTHERS', suggestedActivities: 'Community helpers costume day, Police/Nurse thank you card' },
      { week: 'Week 8 & 9', subTheme: 'FIESTA AND OTHER CELEBRATIONS IN OUR COMMUNITY', suggestedActivities: 'Fiesta banderitas making, Simple tribal rhythm dance' },
    ],
  },
  {
    quarter: 'Quarter 4',
    quarterNumber: 4,
    suggestedContent: 'Appreciation of the Beautiful World We Live In',
    theme: 'GOD CREATED A BEAUTIFUL WORLD FOR US',
    month: 'March - May',
    weeks: [
      { week: 'Week 1 & 2', subTheme: 'I HAVE MY TWO EYES TO SEE', suggestedActivities: 'Color binoculars craft, Eye safety demonstration' },
      { week: 'Week 3 & 4', subTheme: 'I HAVE MY TWO EARS TO HEAR', suggestedActivities: 'Listening walk, Loud vs soft sounds shaker activity' },
      { week: 'Week 5', subTheme: 'I HAVE MY NOSE TO SMELL', suggestedActivities: 'Pleasant vs unpleasant scent exploration (calamansi, flowers)' },
      { week: 'Week 6', subTheme: 'I HAVE MY TONGUE TO TASTE THE FOOD I EAT', suggestedActivities: 'Sweet, sour, salty taste test plate' },
      { week: 'Week 7', subTheme: 'I HAVE SKIN ALL OVER MY BODY TO FEEL', suggestedActivities: 'Rough, smooth, soft tactile fabric board' },
      { week: 'Week 8', subTheme: 'WHAT IS THE WEATHER IS IT SUNNY? OR RAINY?', suggestedActivities: 'Weather wheel rotation, Sunny hat & umbrella dress up' },
      { week: 'Week 9', subTheme: 'HOW DO YOU FEEL WHEN IT\'S SUNNY? CLOUDY? OR RAINY?', suggestedActivities: 'Weather feelings drawing, Rainy day indoor songs' },
      { week: 'Week 10', subTheme: 'WHAT DO WE DO ON A STORMY WEATHER?', suggestedActivities: 'Emergency bag familiarization, Storm safety drill' },
    ],
  },
];

export const preK2Curriculum = [
  {
    quarter: 'Quarter 1',
    quarterNumber: 1,
    suggestedContent: 'Self-Identity',
    theme: 'MORE ABOUT MYSELF AND MY SCHOOL',
    month: 'August - October',
    weeks: [
      { week: 'Week 1 & 2', subTheme: 'WHO AM I ?', suggestedActivities: 'Full name badge, Self-portrait tracing, All About Me poster' },
      { week: 'Week 3', subTheme: 'I AM SPECIAL', suggestedActivities: 'Unique fingerprint tree, Talent sharing showcase' },
      { week: 'Week 4 & 5', subTheme: 'I BELONG TO A CLASS', suggestedActivities: 'Classroom areas scavenger hunt, Class rules picture pledge' },
      { week: 'Week 6', subTheme: 'I HAVE FEELINGS', suggestedActivities: 'Empathy puppets, Calming corner breathing exercise' },
      { week: 'Week 7 & 8', subTheme: 'I CAN DO MANY THINGS', suggestedActivities: 'Obstacle balance course, Scissor cutting wavy lines' },
      { week: 'Week 9 & 10', subTheme: 'I CAN KEEP MYSELF CLEAN AND HEALTHY', suggestedActivities: 'Daily hygiene habit tracker, Nail & hair grooming chart' },
    ],
  },
  {
    quarter: 'Quarter 2',
    quarterNumber: 2,
    suggestedContent: 'Family Interaction',
    theme: 'MY FAMILY AND ME',
    month: 'October - December',
    weeks: [
      { week: 'Week 1 & 2', subTheme: 'MY FAMILY AND ME', suggestedActivities: 'Family members role play, Family portrait collage' },
      { week: 'Week 3 & 4', subTheme: 'I BELONG TO A FAMILY', suggestedActivities: 'Sharing family chores circle, Helping hands handprint tree' },
      { week: 'Week 5 & 6', subTheme: 'OUR FAMILY HAS A HOME', suggestedActivities: 'Parts of the house puzzle, Safe vs dangerous home objects' },
      { week: 'Week 7 & 8', subTheme: 'OUR FAMILY WORKS TOGETHER', suggestedActivities: 'Teamwork cleanup games, Family cooking recipe pretend' },
      { week: 'Week 7 & 8', subTheme: 'MY FAMILY KEEPS ME HEALTHY AND SAFE', suggestedActivities: 'Safe touch awareness, Calling parents/emergency contact' },
      { week: 'Week 9 & 10', subTheme: 'I LOVE MY FAMILY', suggestedActivities: 'Thank you card craft for parents, Family love song' },
    ],
  },
  {
    quarter: 'Quarter 3',
    quarterNumber: 3,
    suggestedContent: 'Interaction with Others and the Surroundings',
    theme: 'MY COMMUNITY',
    month: 'January - March',
    weeks: [
      { week: 'Week 1 & 2', subTheme: 'MY FRIENDS AND OTHERS', suggestedActivities: 'Friendship bracelet bead stringing, Turn-taking board games' },
      { week: 'Week 3 to 5', subTheme: 'ME AND MY SURROUNDINGS', suggestedActivities: 'Community map floor mat, Identifying church, clinic, plaza' },
      { week: 'Week 6 & 7', subTheme: 'WE TAKE CARE OR OUR SURROUNDINGS', suggestedActivities: 'Segregation trash bin practice, Center garden watering' },
      { week: 'Week 8 to 10', subTheme: 'HAPPY DAYS IN MY COMMUNITY', suggestedActivities: 'Local festival headpiece craft, Community gratitude circle' },
    ],
  },
  {
    quarter: 'Quarter 4',
    quarterNumber: 4,
    suggestedContent: 'Appreciation of the Beautiful World We Live In',
    theme: 'GOD CREATED A BEAUTIFUL WORLD FOR US',
    month: 'March - May',
    weeks: [
      { week: 'Week 1', subTheme: 'LAND AND WATER, MOON AND STARS', suggestedActivities: 'Day and night sky sensory bin, Glow stars constellation art' },
      { week: 'Week 2', subTheme: 'DIFFERENT PLANTS AROUND US', suggestedActivities: 'Tree bark rubbing, Plant life cycle story cards' },
      { week: 'Week 3 & 4', subTheme: 'DIFFERENT ANIMALS AROUND US', suggestedActivities: 'Animal classification (water, land, sky), Animal habitats' },
      { week: 'Week 5', subTheme: 'PETS', suggestedActivities: 'Pet feeding routine role play, Caring for gentle pets chart' },
      { week: 'Week 6 & 7', subTheme: 'RIVERS, LAKES AND SEAS, MOUNTAINS & HILLS', suggestedActivities: 'Clay mountain molding, Water flow sensory table' },
      { week: 'Week 8 & 9', subTheme: 'WE CAN VISIT OTHER PLACES', suggestedActivities: 'Transportation vehicles sorting (land, sea, air), Travel luggage pack' },
      { week: 'Week 10', subTheme: 'WE THANK GOD FOR A WONDERFUL SCHOOL YEAR', suggestedActivities: 'Year-end memory scrapbook, Toddler moving-up ceremony practice' },
    ],
  },
];

// Static baseline arrays removed — CDCs and Teachers are read strictly from live Supabase tables (`child_development_centers`, `teachers`).
export const realCdcsList = [];
export const realTeachersList = [];

// Baseline Initial Curriculum Assignments (Strictly empty: no assigned topics appear until MSWDO uploads/assigns an activity from the curriculum guide)
export const initialCurriculumAssignments = [];

/**
 * Checks whether a teacher/profile object or teacher name represents a dummy/test account
 * such as "Teacher Test" or "Teacher User" that must be excluded from the system.
 */
export function isDummyTeacherAccount(teacherOrProfile) {
  if (!teacherOrProfile) return false;
  const rawName =
    typeof teacherOrProfile === 'string'
      ? teacherOrProfile
      : teacherOrProfile.full_name ||
        teacherOrProfile.teacherName ||
        teacherOrProfile.teacher_name ||
        teacherOrProfile.name ||
        '';
  const rawEmail =
    typeof teacherOrProfile === 'object' && teacherOrProfile !== null
      ? teacherOrProfile.email || ''
      : '';

  const cleanedName = String(rawName)
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  const cleanedEmail = String(rawEmail).trim().toLowerCase();

  if (
    /^(teacher\s*test|test\s*teacher|teacher\s*user|user\s*teacher|demo\s*teacher|sample\s*teacher|test\s*account|teacher\s*account|teacher)$/i.test(
      cleanedName
    ) ||
    cleanedName.includes('teacher test') ||
    cleanedName.includes('test teacher') ||
    cleanedName.includes('teacher user') ||
    cleanedName.includes('user teacher')
  ) {
    return true;
  }

  if (
    cleanedEmail &&
    (/^(teacher\.?test|test\.?teacher|teacher\.?user|user\.?teacher|demo\.?teacher)/i.test(
      cleanedEmail
    ) ||
      cleanedEmail === 'teacher@test.com' ||
      cleanedEmail === 'test@earlylearn.ph' ||
      cleanedEmail === 'teacher@earlylearn.ph')
  ) {
    return true;
  }

  return false;
}

/**
 * Purges any cached "Teacher Test" or "Teacher User" entries from localStorage overrides.
 */
export function purgeDummyTeacherAccountsFromLocalStorage() {
  try {
    const rawOverrides = localStorage.getItem('earlylearn_teacher_profiles_override');
    if (rawOverrides) {
      const parsed = JSON.parse(rawOverrides);
      if (parsed && typeof parsed === 'object') {
        let changed = false;
        Object.keys(parsed).forEach((key) => {
          if (isDummyTeacherAccount(parsed[key]) || isDummyTeacherAccount(key)) {
            delete parsed[key];
            changed = true;
          }
        });
        if (changed) {
          localStorage.setItem('earlylearn_teacher_profiles_override', JSON.stringify(parsed));
        }
      }
    }
  } catch {
    // ignore
  }
}

/**
 * Helper to retrieve authentic curriculum assignments deployed by MSWD,
 * purging any legacy dummy, placeholder, or test assignments.
 */
export function getCleanCurriculumAssignments() {
  try {
    const saved = localStorage.getItem('earlylearn_curriculum_assignments');
    if (!saved) return [];
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    const filtered = parsed
      .filter(
        (a) =>
          a &&
          a.id &&
          a.topicTitle &&
          !a.is_deleted &&
          a.topicTitle !== 'Prescribed ECCD Topic' &&
          !/^asg-0[1-9]|^asg-1[0-5]|^asg-07-.*|^asg-test-.*$/.test(a.id) &&
          !a.isDummy &&
          !isDummyTeacherAccount(a.teacherName)
      )
      .map((a) => {
        if (a.topicTitle === 'Curriculum Learning Topic') {
          const curr = (a.level || '').toLowerCase() === 'pre-k2' ? preK2Curriculum : preK1Curriculum;
          const qNum = a.quarter || (Array.isArray(a.quarters) && a.quarters[0]) || 1;
          const qObj = curr.find((q) => q.quarterNumber === qNum) || curr[0];
          const wStr = Array.isArray(a.weeks) && a.weeks.length > 0 ? a.weeks[0] : a.week;
          const wObj = qObj?.weeks?.find((w) => w.week === wStr) || qObj?.weeks?.[0];
          return {
            ...a,
            week: wObj?.week || a.week || 'Week 1',
            topicTitle: wObj?.subTheme || qObj?.theme || 'MSWD Assigned Topic',
            subTheme: wObj?.subTheme || a.subTheme || qObj?.theme || 'MSWD Assigned Topic',
            theme: a.theme || qObj?.theme || 'TELL ME ABOUT YOURSELF',
          };
        }
        return a;
      });

    // Deduplicate any broadcast assignments created for "all" teachers or duplicated across the 84-teacher loop
    const seenAllKeys = new Set();
    const dedupedList = [];
    filtered.forEach((a) => {
      const isBroadcast =
        a.targetType === 'all' ||
        a.teacherName === 'All Teachers' ||
        a.cdcName === 'All Child Development Centers' ||
        a.cdcName === 'All CDCs';

      if (isBroadcast) {
        const key = `all-${(a.level || '').toLowerCase()}-${a.quarter || 1}-${(a.week || '').toLowerCase()}-${(a.topicTitle || a.subTheme || '').toLowerCase().trim()}`;
        if (seenAllKeys.has(key)) {
          return; // Skip duplicate broadcast assignment
        }
        seenAllKeys.add(key);
        dedupedList.push({
          ...a,
          targetType: 'all',
          teacherId: 'all',
          teacherName: 'All Teachers',
          cdcName: 'All Child Development Centers',
          barangay: 'all',
        });
      } else {
        dedupedList.push(a);
      }
    });

    if (dedupedList.length !== parsed.length) {
      localStorage.setItem('earlylearn_curriculum_assignments', JSON.stringify(dedupedList));
    }
    return dedupedList;
  } catch {
    return [];
  }
}

/**
 * Extracts concise, navigable topic choices strictly from what MSWD has assigned to the teacher.
 * Never returns unassigned curriculum guide lessons.
 */
export function extractMswdTopicChoices(myAssignedTopics = []) {
  const choices = [];
  const seenKeys = new Set();

  (myAssignedTopics || []).forEach((asg) => {
    if (!asg || asg.is_deleted) return;
    const normLevel = (asg.level || '').toUpperCase().includes('2') ? 'PRE-K2' : 'PRE-K1';
    const qNum = Number(asg.quarter || (Array.isArray(asg.quarters) && asg.quarters[0]) || 1);

    // If assignment explicitly carries multiple topic items deployed by MSWD
    if (Array.isArray(asg.assignedTopics) && asg.assignedTopics.length > 0) {
      asg.assignedTopics.forEach((t, idx) => {
        const w = t.week || asg.week || 'Week 1';
        const sub = t.subTheme || t.topicTitle || asg.topicTitle || asg.subTheme;
        if (!sub) return;
        const tQ = Number(t.quarter || qNum);
        const key = `${normLevel}-Q${tQ}-${w}-${sub}`.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          choices.push({
            choiceKey: `${asg.id}-${idx}`,
            assignmentId: asg.id,
            level: normLevel,
            quarter: tQ,
            week: w,
            subTheme: sub,
            theme: t.theme || asg.theme || '',
            suggestedActivities: t.suggestedActivities || asg.suggestedActivities || '',
            deadline: asg.deadline || null,
            notes: asg.notes || '',
            status: asg.status || 'Pending',
          });
        }
      });
      return;
    }

    const weekStr = asg.week || (Array.isArray(asg.weeks) && asg.weeks[0]) || 'Week 1';
    const subThemeStr = asg.topicTitle || asg.subTheme || '';
    if (!subThemeStr) return;

    const key = `${normLevel}-Q${qNum}-${weekStr}-${subThemeStr}`.toLowerCase();
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      choices.push({
        choiceKey: asg.id,
        assignmentId: asg.id,
        level: normLevel,
        quarter: qNum,
        week: weekStr,
        subTheme: subThemeStr,
        theme: asg.theme || '',
        suggestedActivities: asg.suggestedActivities || asg.suggestedContent || '',
        deadline: asg.deadline || null,
        notes: asg.notes || '',
        status: asg.status || 'Pending',
      });
    }
  });

  return choices;
}

/**
 * Formats assigned quarters and weeks into human-readable text
 * e.g., "Q1 (Week 1)" or "Q1 (All Weeks)" or "Q1, Q2 (All Weeks)"
 */
export function formatAssignmentCoverage(asg) {
  if (!asg) return '-';
  const qList = (asg.quarters || []).sort((a, b) => a - b);
  const qStr = qList.map((q) => `Q${q}`).join(', ');

  const hasSpecificWeeks =
    asg.weeks &&
    asg.weeks !== 'all' &&
    Array.isArray(asg.weeks) &&
    asg.weeks.length > 0 &&
    !asg.weeks.includes('all');

  if (hasSpecificWeeks) {
    return `${qStr} (${asg.weeks.join(', ')})`;
  }

  if (qList.length === 4) {
    return 'Q1 – Q4 (Full Year / All Weeks)';
  }
  return `${qStr} (All Weeks)`;
}

// Real Modules Uploaded by Teachers for Activity Monitoring (Populated as teachers post activities)
export const initialTeacherModules = [];

/**
 * Checks whether a Supabase `materials` row is an authentic teacher-uploaded material/activity
 * rather than one of the 70+ seeded student bilingual review flashcards (Alphabet, Numbers, Colors, Shapes, Animals, Stories)
 * or an internal `[MSWD_ASSIGNMENT]` sync record.
 */
export function isAuthenticSupabaseMaterial(m) {
  if (!m || !m.title) return false;
  if (
    m.title.startsWith('[MSWD_ASSIGNMENT]') ||
    m.title.startsWith('[MEDIA_CHUNK]') ||
    m.title.startsWith('[TEACHER_ANNOUNCEMENT]') ||
    m.title.startsWith('[ECCD_ASSESSMENT]') ||
    m.title.startsWith('[TEACHER_PROFILE_SYNC]')
  ) {
    return false;
  }

  // All real teacher uploads store a JSON object with `__metadata: true` inside `content_text`
  if (m.content_text && typeof m.content_text === 'string' && m.content_text.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(m.content_text);
      if (parsed && parsed.__metadata === true) {
        if (isDummyTeacherAccount(parsed.teacher_name)) return false;
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Checks whether a localStorage `earlylearn_teacher_modules` entry is an authentic teacher-uploaded module
 * rather than a seeded student category review card or dummy placeholder.
 */
export function isAuthenticLocalTeacherModule(m) {
  if (!m || !m.id || !m.title) return false;
  if (/^mod-0[1-9]$|^mod-1[0-2]$/.test(String(m.id))) return false;
  if (
    m.title.startsWith('[MSWD_ASSIGNMENT]') ||
    m.title.startsWith('[TEACHER_ANNOUNCEMENT]') ||
    m.title.startsWith('[ECCD_ASSESSMENT]') ||
    m.title.startsWith('[TEACHER_PROFILE_SYNC]')
  ) {
    return false;
  }
  if (isDummyTeacherAccount(m.teacher_name)) return false;

  // Exclude seeded bilingual category flashcards that were accidentally cached from Supabase
  if (
    !m.is_custom_teacher_upload &&
    ((m.teacher_name === 'CDC Teacher' && m.cdc_name === 'Daycare Center') ||
      (m.from_supabase && !m.sub_theme && m.theme === 'Early Childhood Learning') ||
      (m.title.includes(' / ') && !m.title.startsWith('[')))
  ) {
    return false;
  }

  return true;
}

/**
 * Strips any parenthetical CDC / center suffix and any leading "Teacher " prefix
 * from a teacher's display name so "Teacher" is never doubled.
 * e.g., "Teacher Juliet Paduhilag Pastrano (DALIRIG CHILD DEVELOPMENT CENTER)"
 *    -> "Juliet Paduhilag Pastrano"
 */
export function cleanTeacherDisplayName(rawName) {
  if (!rawName) return '';
  return String(rawName)
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(?:teacher\s+)+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes a teacher name for strict comparison (stripping titles like "Teacher", parentheticals, etc.)
 */
export function normalizeTeacherName(name) {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(?:teacher\s+)+/i, '')
    .replace(/\b(teacher|cdw|cdt|aide|day\s*care\s*worker|volunteer|mswdo|manolo\s*fortich|admin)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Finds the matching baseline teacher in `realTeachersList` (`tch-01`..`tch-84`)
 * using baseline_id, id, previous/baseline name, current name, or non-generic email.
 */
export function findBaselineTeacherMatch() {
  return null;
}

/**
 * Saves a teacher's updated profile to localStorage overrides AND syncs it to Supabase
 * (`auth.updateUser`, `profiles`, `teachers`, `cdcs`, and `[TEACHER_PROFILE_SYNC]` in `materials`)
 * so that MSWD Admin Dashboard immediately receives the update across tabs and devices.
 */
export async function saveTeacherProfileSyncToSupabase(supabaseClient, profileInput = {}) {
  const cleanName = cleanTeacherDisplayName(profileInput.full_name || '');
  const baselineMatch = findBaselineTeacherMatch(profileInput);

  const baselineId = profileInput.baseline_id || baselineMatch?.id || null;
  const baselineName =
    cleanTeacherDisplayName(profileInput.baseline_name || profileInput.previous_name || baselineMatch?.full_name || '') ||
    cleanName;
  const baselineEmail = profileInput.baseline_email || baselineMatch?.email || '';

  const effectiveBarangay =
    profileInput.barangay || baselineMatch?.barangay || 'Manolo Fortich';
  const effectiveCdcName =
    profileInput.cdc_name ||
    baselineMatch?.cdc_name ||
    `${effectiveBarangay} Child Development Center`;

  // Resolve real PostgreSQL UUID for cdc_id from `public.cdcs`
  let resolvedCdcUuid = null;
  const isUuid = (val) =>
    Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

  if (isUuid(profileInput.cdc_id)) {
    resolvedCdcUuid = String(profileInput.cdc_id).trim();
  }

  if (supabaseClient) {
    try {
      const { data: cdcRows } = await supabaseClient
        .from('child_development_centers')
        .select('id, name, barangay');
      if (Array.isArray(cdcRows) && cdcRows.length > 0) {
        const targetCdcNorm = effectiveCdcName.trim().toLowerCase();
        const targetBrgyNorm = effectiveBarangay.trim().toLowerCase();
        const exactCdc =
          cdcRows.find((c) => (c.name || '').trim().toLowerCase() === targetCdcNorm) ||
          cdcRows.find(
            (c) =>
              (c.barangay || '').trim().toLowerCase() === targetBrgyNorm &&
              ((c.name || '').toLowerCase().includes(targetCdcNorm.replace(/\s*child development center$/i, '')) ||
                targetCdcNorm.includes((c.name || '').toLowerCase().replace(/\s*child development center$/i, '')))
          ) ||
          cdcRows.find((c) => (c.barangay || '').trim().toLowerCase() === targetBrgyNorm);

        if (exactCdc?.id && isUuid(exactCdc.id)) {
          resolvedCdcUuid = exactCdc.id;
        }
      }
    } catch {
      // ignore
    }
  }

  const syncRecord = {
    __teacher_profile_sync: true,
    id: profileInput.id || baselineId || `tch-custom-${Date.now()}`,
    auth_id: isUuid(profileInput.id) ? profileInput.id : null,
    baseline_id: baselineId,
    baseline_name: baselineName,
    baseline_email: baselineEmail,
    previous_name: cleanTeacherDisplayName(profileInput.previous_name || '') || baselineName,
    full_name: cleanName,
    barangay: effectiveBarangay,
    cdc_id: resolvedCdcUuid,
    cdc_name: effectiveCdcName,
    contact_number: profileInput.contact_number || '',
    packed_contact: profileInput.packed_contact || profileInput.contact_number || '',
    registration_code: profileInput.registration_code || '',
    email: profileInput.email || baselineEmail || '',
    bio: profileInput.bio || '',
    designation: profileInput.designation || baselineMatch?.designation || 'Child Development Teacher (CDT)',
    updated_at: new Date().toISOString(),
  };

  // 1. Save to localStorage override map under all lookup keys
  try {
    const overrides = JSON.parse(localStorage.getItem('earlylearn_teacher_profiles_override') || '{}');
    if (syncRecord.id) overrides[syncRecord.id] = syncRecord;
    if (syncRecord.auth_id) overrides[syncRecord.auth_id] = syncRecord;
    if (baselineId) overrides[baselineId] = syncRecord;
    if (cleanName) overrides[cleanName.toLowerCase()] = syncRecord;
    if (baselineName) overrides[baselineName.toLowerCase()] = syncRecord;
    if (syncRecord.previous_name) overrides[syncRecord.previous_name.toLowerCase()] = syncRecord;
    if (syncRecord.email && !syncRecord.email.toLowerCase().startsWith('admin@')) {
      overrides[syncRecord.email.toLowerCase()] = syncRecord;
    }
    if (baselineEmail) {
      overrides[baselineEmail.toLowerCase()] = syncRecord;
    }
    localStorage.setItem('earlylearn_teacher_profiles_override', JSON.stringify(overrides));
    localStorage.setItem('earlylearn_active_teacher_profile', JSON.stringify(syncRecord));
  } catch {
    // ignore
  }

  if (supabaseClient) {
    // 2. Update Supabase `profiles` table if `auth_id` is a valid UUID
    if (syncRecord.auth_id) {
      try {
        await supabaseClient
          .from('profiles')
          .update({
            full_name: cleanName,
            barangay: effectiveBarangay,
          })
          .eq('id', syncRecord.auth_id);
      } catch {
        // ignore
      }
    }

    // 3. Update Supabase `teachers` table with valid normalized columns + ensure active class
    if (syncRecord.auth_id) {
      try {
        const teacherUpdate = {
          updated_at: new Date().toISOString(),
        };
        if (resolvedCdcUuid) {
          teacherUpdate.cdc_id = resolvedCdcUuid;
        }
        if (profileInput.registration_code) {
          teacherUpdate.registration_code = String(profileInput.registration_code).trim().toUpperCase();
        }
        await supabaseClient
          .from('teachers')
          .update(teacherUpdate)
          .eq('id', syncRecord.auth_id);

        if (resolvedCdcUuid) {
          const { count: classCount } = await supabaseClient
            .from('classes')
            .select('id', { count: 'exact', head: true })
            .eq('teacher_id', syncRecord.auth_id)
            .eq('is_active', true);
          if (!classCount) {
            await supabaseClient.from('classes').insert({
              cdc_id: resolvedCdcUuid,
              teacher_id: syncRecord.auth_id,
              name: `Pre-K1 (${String(syncRecord.auth_id).slice(0, 6)})`,
              level: 'Pre-K1',
              school_year: '2026-2027',
              is_active: true,
            });
          }
        }
      } catch {
        // ignore
      }
    }

    // 4. Update `official_teacher_name` on the matched `cdcs` row if we have a UUID
    if (resolvedCdcUuid && cleanName) {
      try {
        await supabaseClient
          .from('child_development_centers')
          .update({ official_teacher_name: cleanName })
          .eq('id', resolvedCdcUuid);
      } catch {
        // ignore
      }
    }

    // 5. Upsert `[TEACHER_PROFILE_SYNC]` record in `public.materials` for guaranteed cross-device MSWD sync
    try {
      const syncKey = baselineId || syncRecord.auth_id || normalizeTeacherName(cleanName);
      const syncTitle = `[TEACHER_PROFILE_SYNC] ${syncKey}`;

      const { data: existingRows } = await supabaseClient
        .from('materials')
        .select('id, title, content_text')
        .ilike('title', '[TEACHER_PROFILE_SYNC]%');

      let matchingMatId = null;
      if (Array.isArray(existingRows)) {
        for (const r of existingRows) {
          if (r.title === syncTitle) {
            matchingMatId = r.id;
            break;
          }
          try {
            const p = JSON.parse(r.content_text || '{}');
            if (
              p?.__teacher_profile_sync &&
              ((baselineId && p.baseline_id === baselineId) ||
                (syncRecord.auth_id && p.auth_id === syncRecord.auth_id) ||
                (normalizeTeacherName(p.full_name) &&
                  normalizeTeacherName(p.full_name) === normalizeTeacherName(cleanName)))
            ) {
              matchingMatId = r.id;
              break;
            }
          } catch {
            // ignore
          }
        }
      }

      if (matchingMatId) {
        await supabaseClient
          .from('materials')
          .update({
            title: syncTitle,
            content_text: JSON.stringify(syncRecord),
            status: 'approved',
          })
          .eq('id', matchingMatId);
      } else {
        let catId = null;
        const { data: cats } = await supabaseClient.from('categories').select('id').limit(1);
        catId = cats?.[0]?.id || null;
        await supabaseClient.from('materials').insert({
          category_id: catId,
          type: 'story',
          title: syncTitle,
          age_range: '3-5',
          status: 'approved',
          content_text: JSON.stringify(syncRecord),
        });
      }
    } catch {
      // ignore
    }
  }

  try {
    invalidateCache('synced-teachers-list');
    window.dispatchEvent(new CustomEvent('earlylearn_teachers_updated', { detail: syncRecord }));
    window.dispatchEvent(new CustomEvent('earlylearn_teacher_profile_saved', { detail: syncRecord }));
  } catch {
    // ignore
  }

  return syncRecord;
}

/**
 * Fetches and merges the authoritative list of teachers across:
 * 1. `realTeachersList` (84 official MSWDO teachers)
 * 2. Supabase `public.teachers`
 * 3. Supabase `public.profiles` (role = 'teacher')
 * 4. Supabase `public.materials` (`[TEACHER_PROFILE_SYNC]` cross-device profile updates)
 * 5. `localStorage` (`earlylearn_teacher_profiles_override`)
 *
 * Updates matching baseline teachers in place so there are never duplicate rows or stale names.
 */
export async function fetchSyncedTeachersList(supabaseClient, { force = false } = {}) {
  return dedupeInFlight(
    'synced-teachers-list',
    () => _fetchSyncedTeachersListUncached(supabaseClient),
    { ttlMs: supabaseClient ? 60_000 : 0, force }
  );
}

async function _fetchSyncedTeachersListUncached(supabaseClient) {
  purgeDummyTeacherAccountsFromLocalStorage();

  // Start with an empty roster populated strictly from live Supabase tables
  const roster = [];

  const applyUpdateToRoster = (incoming) => {
    if (!incoming || isDummyTeacherAccount(incoming)) return;
    const cleanIncName = cleanTeacherDisplayName(incoming.full_name || '');
    if (!cleanIncName) return;

    const incNormName = normalizeTeacherName(cleanIncName);
    const prevNormName = normalizeTeacherName(incoming.previous_name || incoming.baseline_name || '');
    const incEmail = String(incoming.email || '').trim().toLowerCase();
    const baseEmail = String(incoming.baseline_email || '').trim().toLowerCase();

    // Find matching entry in roster
    let idx = -1;
    if (incoming.baseline_id) {
      idx = roster.findIndex((r) => r.id === incoming.baseline_id || r.baseline_id === incoming.baseline_id);
    }
    if (idx === -1 && incoming.id) {
      idx = roster.findIndex((r) => r.id === incoming.id || r.auth_id === incoming.id);
    }
    if (idx === -1 && prevNormName.length >= 3) {
      idx = roster.findIndex((r) => normalizeTeacherName(r.full_name) === prevNormName);
    }
    if (idx === -1 && incNormName.length >= 3) {
      idx = roster.findIndex((r) => {
        const rNorm = normalizeTeacherName(r.full_name);
        return rNorm === incNormName || (rNorm.length >= 5 && (rNorm.includes(incNormName) || incNormName.includes(rNorm)));
      });
    }
    if (idx === -1 && baseEmail && !baseEmail.startsWith('admin@')) {
      idx = roster.findIndex((r) => (r.email || '').trim().toLowerCase() === baseEmail);
    }
    if (idx === -1 && incEmail && !incEmail.startsWith('admin@')) {
      idx = roster.findIndex((r) => (r.email || '').trim().toLowerCase() === incEmail);
    }

    const resolvedCdcName =
      incoming.cdc_name ||
      incoming.cdcs?.name ||
      (idx >= 0 ? roster[idx].cdc_name : null) ||
      (incoming.barangay ? `${incoming.barangay} Child Development Center` : null);

    const resolvedBrgy =
      incoming.barangay ||
      incoming.cdcs?.barangay ||
      (idx >= 0 ? roster[idx].barangay : null) ||
      'Manolo Fortich';

    if (idx >= 0) {
      const existing = roster[idx];
      roster[idx] = {
        ...existing,
        auth_id: incoming.auth_id || (incoming.id !== existing.id ? incoming.id : existing.auth_id) || null,
        full_name: cleanIncName || existing.full_name,
        barangay: resolvedBrgy || existing.barangay,
        cdc_id: incoming.cdc_id || existing.cdc_id || null,
        cdc_name: resolvedCdcName || existing.cdc_name,
        cdcs: {
          name: resolvedCdcName || existing.cdc_name,
          barangay: resolvedBrgy || existing.barangay,
        },
        contact_number: incoming.contact_number || existing.contact_number || null,
        email:
          incEmail && !incEmail.startsWith('admin@')
            ? incoming.email
            : existing.email || incoming.email || null,
        bio: incoming.bio !== undefined ? incoming.bio : existing.bio,
        registration_code: incoming.registration_code || existing.registration_code || null,
        updated_at: incoming.updated_at || existing.updated_at || null,
      };
    } else {
      roster.unshift({
        id: incoming.id || `tch-${Date.now()}`,
        auth_id: incoming.auth_id || incoming.id || null,
        baseline_id: incoming.baseline_id || null,
        full_name: cleanIncName,
        designation: incoming.designation || 'Child Development Teacher (CDT)',
        barangay: resolvedBrgy,
        cdc_id: incoming.cdc_id || null,
        cdc_name: resolvedCdcName,
        cdcs: {
          name: resolvedCdcName,
          barangay: resolvedBrgy,
        },
        contact_number: incoming.contact_number || null,
        email: incoming.email || null,
        bio: incoming.bio || null,
        registration_code: incoming.registration_code || null,
        updated_at: incoming.updated_at || null,
      });
    }
  };

  if (supabaseClient) {
    // 1. Load from Supabase `teachers` table
    try {
      const { data: teachersData } = await supabaseClient
        .from('teachers')
        .select('id, full_name, barangay, contact_number, email, cdc_id, child_development_centers(id, name, barangay)')
        .order('full_name');
      if (Array.isArray(teachersData)) {
        teachersData.forEach((t) => {
          if (isDummyTeacherAccount(t)) {
            if (t.id) {
              (async () => {
                try {
                  await supabaseClient.from('teachers').delete().eq('id', t.id);
                } catch {
                  // Best-effort dummy cleanup
                }
              })();
            }
            return;
          }
          applyUpdateToRoster({
            ...t,
            cdc_name: t.child_development_centers?.name || t.cdc_name || null,
          });
        });
      }
    } catch {
      // ignore
    }

    // 2. Load from Supabase `profiles` table
    try {
      const { data: profilesData } = await supabaseClient
        .from('profiles')
        .select('*')
        .eq('role', 'teacher')
        .order('full_name');
      if (Array.isArray(profilesData)) {
        profilesData.forEach((prof) => {
          if (isDummyTeacherAccount(prof)) {
            return;
          }
          applyUpdateToRoster(prof);
        });
      }
    } catch {
      // ignore
    }

    // 3. Load `[TEACHER_PROFILE_SYNC]` records from Supabase `materials`
    try {
      const { data: syncMats } = await supabaseClient
        .from('materials')
        .select('id, title, content_text, created_at')
        .ilike('title', '[TEACHER_PROFILE_SYNC]%')
        .order('created_at', { ascending: true });
      if (Array.isArray(syncMats)) {
        syncMats.forEach((row) => {
          try {
            const parsed = JSON.parse(row.content_text || '{}');
            if (parsed && parsed.__teacher_profile_sync && !isDummyTeacherAccount(parsed)) {
              applyUpdateToRoster(parsed);
            }
          } catch {
            // ignore
          }
        });
      }
    } catch {
      // ignore
    }
  }

  // 4. Apply localStorage overrides (most recent local edits)
  try {
    const overrides = JSON.parse(localStorage.getItem('earlylearn_teacher_profiles_override') || '{}');
    const uniqueOverrides = new Map();
    Object.values(overrides).forEach((ov) => {
      if (!ov || typeof ov !== 'object' || isDummyTeacherAccount(ov)) return;
      const key = ov.baseline_id || ov.id || normalizeTeacherName(ov.full_name);
      if (!key) return;
      const existing = uniqueOverrides.get(key);
      if (
        !existing ||
        new Date(ov.updated_at || 0).getTime() >= new Date(existing.updated_at || 0).getTime()
      ) {
        uniqueOverrides.set(key, ov);
      }
    });
    uniqueOverrides.forEach((ov) => applyUpdateToRoster(ov));
  } catch {
    // ignore
  }

  return roster.filter((t) => !isDummyTeacherAccount(t));
}

/**
 * Deduplicates teacher-uploaded modules/activities so that each teacher has at most
 * 1 record per activity title / topic (preferring Approved / Posted-to-Students / most recent).
 * Also collects any duplicate Supabase row IDs into `duplicate_ids` so stale rows can be cleaned up.
 */
export function deduplicateTeacherModules(list = []) {
  if (!Array.isArray(list)) return [];
  const map = new Map();

  const getScore = (m) => {
    let score = 0;
    if (m.posted_to_students) score += 8;
    if (m.verified_by_mswd || m.status === 'Approved' || m.status === 'approved') score += 4;
    if (m.status === 'Rejected' || m.status === 'rejected' || m.status === 'Needs Revision') score += 2;
    if (m.content_url) score += 1;
    return score;
  };

  for (const rawM of list) {
    if (!rawM || !rawM.title) continue;
    const m = {
      ...rawM,
      teacher_name: cleanTeacherDisplayName(rawM.teacher_name) || rawM.teacher_name,
    };
    const teacherKey =
      normalizeTeacherName(m.teacher_name) ||
      String(m.teacher_id || m.created_by || '').trim().toLowerCase() ||
      'teacher';
    const titleKey = String(m.title || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
    const dedupeKey = `${teacherKey}::${titleKey}`;

    if (!map.has(dedupeKey)) {
      map.set(dedupeKey, {
        ...m,
        duplicate_ids: m.duplicate_ids ? [...m.duplicate_ids] : [m.id].filter(Boolean),
      });
    } else {
      const existing = map.get(dedupeKey);
      const allIds = Array.from(
        new Set([...(existing.duplicate_ids || [existing.id]), m.id].filter(Boolean))
      );

      if (getScore(m) > getScore(existing)) {
        map.set(dedupeKey, {
          ...existing,
          ...m,
          is_deleted: Boolean(m.is_deleted ?? existing.is_deleted),
          deleted_at: m.deleted_at || existing.deleted_at || null,
          posted_to_students: Boolean(m.posted_to_students || existing.posted_to_students),
          target_student_id: m.target_student_id || existing.target_student_id || 'all',
          target_student_name: m.target_student_name || existing.target_student_name || 'All Class Learners',
          content_url: m.content_url || existing.content_url || null,
          file_name: m.file_name || existing.file_name || null,
          duplicate_ids: allIds,
        });
      } else {
        existing.is_deleted = Boolean(existing.is_deleted ?? m.is_deleted);
        if (!existing.deleted_at && m.deleted_at) existing.deleted_at = m.deleted_at;
        existing.posted_to_students = Boolean(existing.posted_to_students || m.posted_to_students);
        if (!existing.content_url && m.content_url) existing.content_url = m.content_url;
        if (!existing.file_name && m.file_name) existing.file_name = m.file_name;
        if (!existing.target_student_name && m.target_student_name) {
          existing.target_student_name = m.target_student_name;
        }
        existing.duplicate_ids = allIds;
      }
    }
  }

  return Array.from(map.values());
}

/**
 * Returns the cleaned, deduplicated list of authentic teacher-uploaded modules from localStorage,
 * automatically purging any seeded student category review items and duplicate topic uploads.
 */
export function getCleanTeacherModulesList() {
  try {
    const saved = localStorage.getItem('earlylearn_teacher_modules');
    if (!saved) return [];
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    const filtered = deduplicateTeacherModules(parsed.filter(isAuthenticLocalTeacherModule));
    if (filtered.length !== parsed.length) {
      localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(filtered));
    }
    return filtered;
  } catch {
    return [];
  }
}

/**
 * Strictly checks whether an MSWD curriculum assignment targets a specific logged-in teacher.
 * - If assigned to ONE teacher (`targetType === 'teacher'` or specific `teacherName`/`teacherId`),
 *   it ONLY matches that exact teacher (never leaking to other teachers in the same barangay/CDC).
 * - Only matches all teachers when `targetType === 'all'` (or `teacherName === 'All Teachers'`).
 */
export function doesAssignmentMatchTeacher(asg, { teacherId, teacherName, barangay, cdcName }) {
  if (!asg || !asg.topicTitle) return false;

  const normMyName = normalizeTeacherName(teacherName);
  const normAsgTeacher = normalizeTeacherName(asg.teacherName);

  // 1. If the assignment names a specific individual teacher, it MUST match this teacher
  const isIndividualTeacherAssignment = Boolean(
    (asg.teacherId && asg.teacherId !== 'all') ||
    (normAsgTeacher.length >= 3 && normAsgTeacher !== 'all teachers' && !normAsgTeacher.includes('all teachers'))
  );

  if (isIndividualTeacherAssignment) {
    const idMatch = Boolean(
      teacherId &&
        asg.teacherId &&
        String(teacherId).trim() === String(asg.teacherId).trim()
    );

    const nameMatch = Boolean(
      normMyName.length >= 3 &&
        normAsgTeacher.length >= 3 &&
        (normMyName === normAsgTeacher ||
          normMyName.includes(normAsgTeacher) ||
          normAsgTeacher.includes(normMyName))
    );

    return idMatch || nameMatch;
  }

  // 2. Broadcast to ALL teachers across the municipality
  if (
    asg.targetType === 'all' ||
    asg.teacherName === 'All Teachers' ||
    normAsgTeacher === 'all teachers' ||
    asg.cdcName === 'All CDCs' ||
    asg.cdcName === 'All Child Development Centers' ||
    asg.barangay === 'all'
  ) {
    return true;
  }

  // 3. If explicitly assigned by CDC only (no specific teacher set)
  if (asg.targetType === 'cdc') {
    const cleanCdc = (c) =>
      String(c || '')
        .toLowerCase()
        .replace(/\b(child\s*development\s*center|day\s*care\s*center|daycare\s*center|cdc|manolo\s*fortich)\b/gi, '')
        .trim();
    const myCdcClean = cleanCdc(cdcName);
    const asgCdcClean = cleanCdc(asg.cdcName);
    return Boolean(myCdcClean.length >= 3 && asgCdcClean.length >= 3 && myCdcClean === asgCdcClean);
  }

  // 4. If explicitly assigned by Barangay only (no specific teacher set)
  if (asg.targetType === 'barangay') {
    const myBrgy = String(barangay || '').trim().toLowerCase();
    const asgBrgy = String(asg.barangay || '').trim().toLowerCase();
    return Boolean(myBrgy && asgBrgy && myBrgy !== 'manolo fortich' && myBrgy === asgBrgy);
  }

  return false;
}
