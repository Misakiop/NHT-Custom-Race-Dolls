/* ==========================================================================
   core/state.js
   ========================================================================== */

export const EXT = new Map();          // runtime textures from imported race mods: path -> {url,w,h}
export const CUSTOM = new Map();       // user-added materials: path -> {n,w,h,data}
export const PENDING_CUSTOM = new Set(); // baked / uploaded textures waiting to be written into the project
export const LS_KEY = 'nht.anatomy.editor.v3';

export const LS_ABOUT_KEY = 'nht.anatomy.about.v1';

export const LS_GIT_KEY = 'nht.anatomy.git.v1';

export const uid = () => 'p' + (++RT.uidSeq).toString(36) + Math.random().toString(36).slice(2, 5);

export const S = {
  project: { name: 'Nice Health Tab · 体型补丁', author: '', packageId: 'Andromeda.NHT.AnatomyPatch', note: '' },
  canvases: [],
  active: null,
  sel: null,
  tab: 'global',
  view: { z: 1, px: 0, py: 0 },
  flags: { grid: true, hitbox: false, icons: false, outline: false },
  kinds: { organ: false, bone: false },
  ui: { q: '', cat: 'all', scope: 'all', pick: null, closed: {}, allClosed: false },
  wins: {},
  winSel: null,
  varSel: null,
  customAssets: [],
  history: [], hi: -1,
  dirty: false,
  lastBoard: null
};

/* ---------- shared mutable runtime state (converged from legacy top-level lets) ---------- */
export const RT = {
  ART_SAVE_PLAN: [],
  BASELINE: null,
  BODY_MAP: null,
  DISK_ART: [],
  DISK_TEX_KEYS: null,
  DISPLAY_LINK: (() => {
  try {
    const v = JSON.parse(localStorage.getItem('nht.displayLink') || 'null');
    if (v && typeof v === 'object') return { toHeight: v.toHeight !== false, toOffset: v.toOffset !== false };
  } catch (e) { }
  return { toHeight: true, toOffset: true };
})(),
  FILE_NOTES: null,
  GIT_PUSH_AUTORETRY: false,
  HAIRS: [],
  HAIR_DISK_FOLDERS: { mods: [], subs: {} },
  HAIR_FITS: null,
  HAIR_MODE: false,
  HAIR_MODE_TARGET: 'preview',
  HAIR_REF: null,
  HOST: null,
  LANG: 'zh',
  MINE_DIRS: null,
  MOD_EXPORT_VERSION: '',
  PENDING_ASSET_TARGET: null,
  PENDING_HAIR_LAYER_SET: null,
  PENDING_HAIR_TARGET: null,
  SEARCH_FOCUS: null,
  SELF: { name: 'NHT_CustomDolls', dir: '' },
  TEX_INDEX_LOADED: false,
  TEX_MISSING: [],
  TEX_VER: Date.now(),
  TPL_PICK_SEL: { body: '', organ: '', bone: '' },
  INJECT_PICK: { srcId: '', q: '', layout: true, hair: true, variants: true },
  UI_DIRTY: true,
  VG_FLOAT: null,
  bidPickFor: 'part',
  cvGroupPending: null,
  delArmTimer: 0,
  dirPurpose: 'race',
  drag: null,
  filePurpose: 'json',
  gitState: { status: null, logs: [], note: '', stateText: '未同步', stateOk: null, info: null, remote: null, busy: false },
  guideDrag: null,
  hairDrag: null,
  hairPickHideAhoge: true,
  hairPickHideBack: true,
  hairPickSet: null,
  hairPickSort: 'default',
  hairPickTarget: 'preview',
  indexDirty: false,
  indexSaveTimer: null,
  injectDir: null,
  modalState: null,
  mxSync: null,
  pendingBodyDef: '',
  pendingBodyDefs: [],
  pendingBodyFiles: [],
  pendingRace: null,
  persistTimer: 0,
  spaceDown: false,
  uidSeq: 0,
  variantPickCat: 'all',
  variantPickCrop: false,
  variantPickNew: false,
  variantPickNewName: '',
  variantPickQ: '',
  winDrag: null,
};
