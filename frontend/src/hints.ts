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
    ['#dashFull', 'Full screen', 'Shows the Dashboard alone, over the whole screen. Good for a big monitor in the office. Press it again (it then says Exit full screen) to come back.'],
    ['.dx-actions a', 'Create job', 'Starts a new job. You go to the Create job page.'],
    ['#dashFilters', 'Filters', 'Choose the time (last 7, 30 or 90 days, this year, or all time), the country, the factory and the person who made the job. Everything on this page changes to match. The factory list shows only the factories of the country you chose.'],
    ['#dxTiles > :nth-child(1)', 'Jobs', 'How many jobs there are, and how many of them are single PO and how many are multiple POs.'],
    ['#dxTiles > :nth-child(2)', 'Purchase orders', 'How many POs were read in all, and about how many each job has.'],
    ['#dxTiles > :nth-child(3)', 'Pieces planned', 'All the pieces of all the POs, and about how many each job has.'],
    ['#dxTiles > :nth-child(4)', 'Done', 'Jobs that were finished with Finish job, and what share of all the jobs that is.'],
    ['#dxTiles > :nth-child(5)', 'In progress', 'Jobs that are not finished yet. It also says at which step most of them are waiting.'],
    ['#dxTiles > :nth-child(6)', 'Active factories', 'How many factories made jobs, with the number of countries and people. If you are a marker creator, this one shows your finished pieces instead.'],
    ['#dxMarkTiles > :nth-child(1)', 'Marker efficiency', 'The average MARKER EFF you typed in the marker sheets, weighted by pieces. It also says for how many of the pieces an efficiency was typed. Empty until you type MARKER EFF.'],
    ['#dxMarkTiles > :nth-child(2)', 'Fabric against the BOM', 'How much more or less fabric the markers use than the BOM allows, with both totals in meters. Empty until you type MARKER LENGTH.'],
    ['#dxMarkTiles > :nth-child(3)', 'Not planned yet', 'Pieces that have no marker yet. Green means every piece has a marker. Otherwise it says in how many fabrics pieces are still left.'],
    ['#dxMarkTiles > :nth-child(4)', 'Markers made', 'The number of markers in all the marker sheets, and how many plies are to be laid.'],
    [cardOf('#dxReady'), 'Can we start cutting?', 'One bar for each job, showing how much of it has a marker (green) and how much does not (red). On the right it says Ready to cut, X to check, or X problems. Press a job to see exactly why: not cut, short, over cut, over the BOM, or a MARKER LENGTH or MARKER EFF still to type.'],
    [cardOf('#dxReadyAll'), 'Jobs by status', 'The same answer as a ring: how many jobs are ready to cut, how many to check first, and how many have a problem. Move the mouse over a part to see the number.'],
    [cardOf('#dxEff'), 'Marker efficiency by fabric', 'The efficiency of each fabric of each job, lowest first. The lowest ones are the markers worth making again.'],
    [cardOf('#dxBom'), 'Fabric per piece: BOM and your markers', 'For each fabric, the grey bar is what the BOM allows for one piece and the other bar is what your markers use. Green is within the BOM, red is over. The percent on the right is the difference.'],
    [cardOf('#dxPlies'), 'Plies to lay, by style', 'How many plies the cutters must lay for each style. Longest first.'],
    [cardOf('#dxMarkers'), 'Markers made, by style', 'How many markers each style has. Longest first.'],
    [cardOf('#dxTime'), 'Jobs created', 'The number of jobs made over time, by day, week or month (it picks one to fit the time you chose). Move the mouse over a column to see the number.'],
    [cardOf('#dxStage'), 'Where the jobs are now', 'How many jobs are at each step: Checking POs, BOM, Pattern details, Marker sheets, or Done.'],
    [cardOf('#dxFactory'), 'Pieces by factory', 'The pieces planned in each factory. The factory with the most is first.'],
    [cardOf('#dxCountry'), 'Jobs by country', 'The share of the jobs that each country has.'],
    [cardOf('#dxPeople'), 'Top marker creators', 'The people ranked by pieces. Under each one: the factory, the number of jobs and how many are done.'],
    [cardOf('#dxMode'), 'Single or multiple POs', 'How many jobs are single PO and how many are multiple POs.'],
    [cardOf('#dxStyles'), 'Top styles by pieces', 'The eight styles with the most pieces.'],
    [cardOf('#dxTable'), 'Factory details', 'One row for each factory: country, jobs, POs, pieces, how many jobs are done or in progress, and a bar for the share finished.'],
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
