// What the Hint button points at: for each page (or step, or marker sheet), the parts of it that can be used, with a
// short sentence each (see guide.ts and knowledge/workflow.md). Only the parts that are on the screen are included, so
// a button that is hidden now (Withdraw approval, a question that is not asked) is simply left out.
// Parts must not overlap: each hole in the blur is cut out separately.
import type { Overview, Spot } from './guide';

type Found = Element | Element[] | null | undefined;
type Pick = string | ((d: Document) => Found);
type Entry = [Pick, string, string];

const shown = (e: Element | null | undefined): e is HTMLElement => {
  if (!e) return false;
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
// The card (dcard) whose heading starts with this text.
const card = (title: string): Pick => (d) => [...d.querySelectorAll('.dcard')].find((c) => shown(c) && c.querySelector('h3')?.textContent?.trim().startsWith(title));
const cardOf = (sel: string): Pick => (d) => d.querySelector(sel)?.closest('.dcard');
const all = (sel: string): Pick => (d) => [...d.querySelectorAll(sel)];

const FLOW: Entry[] = [
  ['.steps', 'The four steps', 'Press a step to go to it. A step opens when the one before it is done.'],
];

const LISTS: Record<string, Entry[]> = {
  dashboard: [
    ['.dx-actions', 'Full screen and Create job', 'Full screen shows the dashboard on its own. + Create job starts a new job.'],
    ['#dashFilters', 'Filters', 'Choose the period, country, factory and person. Every number below follows them.'],
    ['#dxTiles', 'Key numbers', 'The main totals, at a glance.'],
    ['#dxMarkTiles', 'Markers and fabric', 'Numbers about the markers and the fabric they use.'],
    [cardOf('#dxReady'), 'Can we start cutting?', 'Which jobs are ready for the cutting department.'],
    [cardOf('#dxEff'), 'Marker efficiency by fabric', 'How well the markers use each fabric.'],
    [cardOf('#dxStage'), 'Where the jobs are now', 'How many jobs are at each step.'],
  ],
  chooser: [
    ['#singleCard', 'Single PO', 'One PO for one job. Press Start a single PO job.'],
    [(d) => d.querySelector('#multiBtn')?.closest('.choice'), 'Multiple POs', 'Several POs together in one job. Press Start a multiple POs job.'],
    ['#createJobs', 'Your jobs', 'Every job is saved here. Edit opens one, Download makes its Excel file. Search, or use All, In progress and Done to find one.'],
    ['.how', 'How it works', 'The four steps, and what you need for each.'],
  ],
  step1: [
    ...FLOW,
    ['#drop', 'Add PO screenshots', 'Click to choose them, drag them in, or press Ctrl+V. One screenshot for each PO.'],
    ['#thumbs', 'Your screenshots', 'The screenshots you have added.'],
    ['#results .tools', 'Table tools', 'Edit table changes a cell. View screenshots shows the originals. Remove all clears the table.'],
    ['#results .scroll', 'Quantities by size', 'What was read from the POs, one row for each PO color. Compare it with the screenshot.'],
    ['#sizeChart', 'Pieces by size', 'The same quantities as a chart.'],
    ['#checkPos', 'Check table', 'Go through every PO against its screenshot. Next step opens when the table is checked.'],
    [(d) => [d.querySelector('#preview'), d.querySelector('#export')].filter(shown), 'View and download Excel', 'Look at the PO table as an Excel sheet, or download it.'],
    ['#next1', 'Next step', 'Goes to the BOM.'],
  ],
  step2: [
    ...FLOW,
    ['#bomDrop', 'Add BOM screenshots', 'Click to choose them, drag them in, or press Ctrl+V. One or more.'],
    ['#bomList', 'The BOMs that were read', 'Each fabric with its color and Qty. Compare it with your screenshot.'],
    ['#bomMissing', 'A BOM is missing', 'A PO color is in no BOM yet. Add the BOM that has it.'],
    ['#approveBom', 'Approve BOMs', 'When the BOMs match your screenshots, press this.'],
    ['#revokeBom', 'Withdraw approval', 'Takes the approval back, to change the BOMs.'],
    ['#next2', 'Next step', 'Goes to the pattern details.'],
  ],
  step3: [
    ...FLOW,
    ['#patDrop', 'Add pattern details', 'Click to choose the screenshot, or drag it in.'],
    ['#patList', 'The pattern details that were read', 'Compare the list with your screenshot.'],
    ['#patAsk', 'Interlining question', 'Choose how interlining is made into sheets. Each answer shows how many sheets it makes.'],
    ['#cordAsk', 'Cordura question', 'Choose if Cordura is part of the CON sheets or has its own sheet.'],
    ['#patResult', 'Sheets needed', 'The marker sheets this job will have.'],
    ['#approvePat', 'Approve pattern details', 'When the list matches your screenshot, press this.'],
    ['#revokePat', 'Withdraw approval', 'Takes the approval back, to change the pattern details.'],
    ['#next3', 'Next step', 'Goes to the marker sheets.'],
  ],
  step4: [
    ...FLOW,
    ['#patTabs .modeswitch', 'Auto suggestion or Manual', 'Auto suggestion: the app makes the sheets from the pattern and the BOM. Manual: you make them yourself.'],
    ['#patTabs .manform', 'Make a sheet', 'Choose the fabrics and colors, then add the sheet.'],
    [all('#patTabs .sheetcard'), 'Your sheets', 'Press a sheet to open it in a new tab. Make its marker plan there and press Done.'],
  ],
  users: [
    ['#addUser', 'Add user', 'Give a new person access: name, username, factory, country and role.'],
    ['#userSearch', 'Search', 'Find a user by name, username, email, factory or country.'],
    ['#usersTable', 'Workspace users', 'Everyone who can sign in. Edit changes a user. Delete removes one.'],
    [card('Role permissions'), 'Role permissions', 'What each role can open.'],
  ],
  spend: [
    ['#spendRefresh', 'Refresh', 'Reads the latest numbers.'],
    ['#spendPeriod', 'Period', 'Choose which time the numbers cover.'],
    ['.spendtiles', 'Totals', 'Total spend, screenshots read, and the average for each screenshot.'],
    ['#spendBars', 'Spend by user', 'The longest bar spent the most. The colors show PO, BOM and pattern details.'],
    ['#spendTable', 'Details', 'Dollars for each type, with the number of screenshots.'],
  ],
  logs: [
    ['#logRefresh', 'Refresh', 'Reads the latest activity.'],
    ['#logSearch', 'Search', 'Find a PO, a user or an activity.'],
    ['#page-logs .logfilters', 'Filters', 'Choose a user, a type of activity and a period.'],
    ['#logTable', 'User activity', 'What each user did, newest first.'],
    ['.logpager', 'Pages', 'Newer and Older move through the list.'],
  ],
  guide: [
    ['#page-guide .pagehead a.btn', 'Create job', 'Start a new job.'],
    ['.gtoc', 'Contents', 'Press a title to jump to that part.'],
    [(d) => d.querySelector('.gshot button'), 'Screenshots', 'Press a screenshot to see it bigger.'],
  ],
  settings: [
    ['#settingsTabs', 'The lists', 'Countries and factories, Table lengths, and Checking. Press a name to open it.'],
    ['#addCountry', 'Add country', 'Add a new country. Its factories are added in the list below.'],
    ['#masterList', 'Countries and factories', 'Users choose from these when they are added. Add, change or delete them here.'],
    ['#lengthSearch', 'Search', 'Find a fabric and color.'],
    ['#lengthList', 'Saved table lengths', 'The app saves the length typed for each fabric and fills it in next time. Correct or delete one here.'],
    ['.chkrow[data-name="poCheck"]', 'PO check', 'Manual: a person confirms every PO. Auto: POs where both readings agree are ticked by the app.'],
    ['.chkrow[data-name="bomCheck"]', 'BOM checking', 'On: a person compares the BOMs and approves. Off: the job goes on by itself.'],
    ['.chkrow[data-name="patCheck"]', 'Pattern details checking', 'On: a person compares the pattern details and approves. Off: the job goes on by itself.'],
  ],
  // A marker sheet tab.
  sheet: [
    ['.shback', 'Back', 'Closes this sheet and goes back to the steps. Everything is already saved.'],
    ['.dlbtns', 'Download Excel', 'This sheet only, or every sheet in one Excel file.'],
    ['.sheetnav', 'Your sheets', 'Press a name to show that sheet here.'],
    [all('.tlin'), 'Table length', 'Type the length of the cutting table for each fabric, in meters. A green box was filled in from last time: check it.'],
    ['.mstatusrow', 'Limit', 'The most PCS a marker can have, or which rows are too long for the table.'],
    [(d) => [...d.querySelectorAll('.ribbon .rgroup')].filter((g) => !g.querySelector('.mtimeline, .modeswitch')), 'Tools', 'Fill colors, undo, and add, delete or hide rows and columns.'],
    [(d) => d.querySelector('.mtimeline')?.closest('.rgroup'), 'Timeline', 'After Auto plan, play or step through how the plan was made.'],
    ['.modeswitch', 'Auto plan or Manual', 'Auto plan fills the table for you. Manual: you type the ratios and TOTL PLIS yourself.'],
    ['.fbar', 'Formula bar', 'Press any cell: its formula shows here, with the numbers it uses.'],
    ['.mplan .scroll', 'Marker table', 'One row for each marker. PCS, CUT QTY, fabric used and left to cut work themselves out.'],
    ['.donebar', 'Done', 'Press Done when this sheet is finished. Finish job is for the end, when every sheet is done.'],
  ],
};

// The parts of a page that are on the screen now. key: 'dashboard', 'chooser', 'step1'..'step4', a page name, or 'sheet'.
export function pageHints(doc: Document, key: string): Overview | null {
  const list = LISTS[key];
  if (!list) return null;
  const spots: Spot[] = [];
  for (const [pick, title, text] of list) {
    const found = typeof pick === 'string' ? [...doc.querySelectorAll(pick)].find(shown) : pick(doc);
    const target = [found].flat().filter(shown);
    if (target.length) spots.push({ target, title, text });
  }
  return { key, spots };
}
