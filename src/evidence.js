import './evidence.css';
import {activeVehicles} from './operating-profiles.js';

const categories = ['Measured or mapped', 'Planning benchmark', 'Assumed', 'Calculated'];
const [measured, benchmark, assumed, calculated] = categories;
const instances = new WeakMap();
const infrastructureModules = import.meta.glob('./infrastructure.js');
const numbers = new Intl.NumberFormat('en-CH', {maximumFractionDigits: 2});
const format = value => Number.isFinite(value) ? numbers.format(value) : '—';

const links = {
  roads: ['City motor-vehicle counters', 'https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031'],
  classes: ['Rosengartenbrücke classification', 'https://data.stadt-zuerich.ch/dataset/ugz_verkehrsdaten_stundenwerte_rosengartenbruecke'],
  gps: ['Cantonal GPS monitoring, dataset 2850', 'https://geolion.zh.ch/geodatensatz/2850'],
  example: ['Wetzikon corridor monitoring sheet', 'https://maps.zh.ch/system/docs/afv/PDF_Reisezeiten_Routen_GPS/Route100_1.pdf'],
  trains: ['Swiss GTFS timetable, 14 November issue', 'https://data.opentransportdata.swiss/dataset/3d2c18f9-9ef1-463f-a249-5c67604efd74/resource/c19fcd23-d911-4a7d-8f61-2d7d4dff23d1/download/gtfs_fp2026_20261114.zip'],
  osm: ['OpenStreetMap, City of Zürich', 'https://www.openstreetmap.org/relation/1682248'],
  regionalGraph: ['Swiss OpenStreetMap Overpass extract', 'https://overpass.osm.ch/'],
  regional: ['FOSSGIS OpenStreetMap routing service', 'https://routing.openstreetmap.de/about.html'],
  map: ['OpenFreeMap basemap attribution', 'https://openfreemap.org/quick_start/'],
  terrain: ['Mapzen elevation', 'https://www.mapzen.com/projects/elevation/'],
  population: ['City population by quarter', 'https://data.stadt-zuerich.ch/dataset/bev_bestand_jahr_quartier_od3240'],
  quarters: ['Statistical quarter boundaries', 'https://data.stadt-zuerich.ch/dataset/geo_statistische_quartiere'],
  basel: ['Basel urban freight study, printed p. 45', 'https://media.bs.ch/original_file/ae2ad92a743f124bae0e8af462342a304ce745a8/staedtisches-gueterverkehrskonzept-basel-stadt.pdf#page=46'],
  coop: ['Coop 2025 annual report', 'https://report.coop.ch/en/milestones-2025/'],
  migros: ['Migros Logistics network figures', 'https://jobs.migros.ch/de/unsere-unternehmen/migros-logistics/arbeiten-bei-uns/die-mvb-zahlen-fakten'],
  bav: ['Federal planning areas, Zürich–Limmattal', 'https://www.bav.admin.ch/dam/de/sd-web/6P5sfEsZmPWQ/ob-1-1-zuerich-limmattal.pdf'],
  shell: ['CST planning report §13.1, p. 141', 'https://www.bav.admin.ch/dam/de/sd-web/te93mlK6cnaI/sug-erlaeuterungsbericht-cst.pdf#page=141'],
  redesign: ['CST cable redesign, April 2025', 'https://www.cst.ch/wp-content/uploads/2025/04/250424_MM_CST_D.pdf'],
  status: ['CST project status', 'https://www.cst.ch/en/status/'],
};
const sheet = name => ({workbook: name});
function row(kind, group, field, value, note, sources = [], edit = '') {
  return {kind, group, field, value, note, sources, edit};
}
function getRows(options) {
  const s = {...options.result?.scenario, ...options.scenario};
  const r = options.result;
  const validation = r?.neural?.validation;
  const access=options.design?.access;
  const mix = s.smallStoreShare ?? 70;
  const baseReceipt = (mix * 7.5 + (100 - mix) * 20) / 100;
  const {shuttle,...fleets}=activeVehicles(s);
  const area = 'Operating-screen default. Edited infrastructure is evaluated in the network planner.';
  return [
    row(assumed,'Business case','Customer price',options.pricing?'CHF '+format(options.pricing.price)+' per delivered pallet':'Set a customer price on the Tunnel page',options.pricing?.override?'Edited customer price for the full delivery contract.':'Defaults to the modeled direct-truck cost rounded to the nearest cent. Customer willingness to pay and contracts are unknown.'),
    row(calculated,'Business case','Site annual profit or loss',options.design?format(options.design.annualSiteEup)+' site pallets/year':'Per chosen site','Annual revenue equals customer price times the annualized site volume. Annual cost includes surface delivery, handling, site and allocated tunnel costs. The result is an operating estimate after capital recovery, before taxes. Changing price holds volume fixed.'),
    row(calculated,'Traffic comparison','Freight vehicle kilometres','Direct trucks and the tunnel fleet serve identical store orders','The whole-route measure sums freight truck and van kilometres. The Zürich measure clips each leg to the municipal boundary. Bicycles and the underground shuttle are counted separately. Changed freight kilometres describe the modeled deliveries. The measured background city traffic is held fixed in both replays.',[links.quarters,links.osm]),
    row(calculated,'Traffic comparison','Change at a road counter','Directional passages in one observed hour','Assumes the measured count contains the modeled direct deliveries. For each matched counter and hour the estimate subtracts direct-truck crossings and adds hub truck and van crossings. Routes must cross within 16 m and 30° of the inferred direction. Unmapped links, ambiguous directions and implausible hours are excluded. The replay reports coverage and the largest local change.',[links.roads,links.osm]),
    row(calculated,'Traffic comparison','Freight delay','Minutes on direction-matched monitored approaches','Extra driving time over the selected off-peak reference is computed for each eligible leg. This quantifies delay experienced by the freight fleet. A citywide change in congestion for other travelers would need traffic reassignment and junction-capacity data.',[links.gps]),
    row(measured,'Retail demand','Supermarket locations','166 mapped stores in 12 districts','OSM extraction, 4 Dec 2026. A mapped point identifies a possible receiving site. Actual pallet receipts, shop floor areas and loading entrances require separate records.',[links.osm]),
    row(measured,'Retail demand','Population and local activity','452,421 residents · 34 quarters · 1,942 POIs','Population is the city’s 2025 annual stock. The 4 Dec 2026 OSM extract contains 1,143 restaurants, 399 cafés, 266 schools, 124 hotels and 10 hospitals after deduplication. Counts within 500 m describe nearby activity.',[links.population,links.quarters,links.osm]),
    row(benchmark,'Retail demand','Observed drop-size reference','Small shops 5–10 pallets per receipt · medium 15–25 · large above 30','The Basel study reports retailer interviews. Zurich branches can receive multiple shipments by product and day. The model applies these ranges across geography and time.',[links.basel]),
    row(assumed,'Retail demand','Delivery frequency, demand and eligibility',format(s.deliveriesPerDay??1)+' receipts/store/day · '+format(s.demand??100)+'% demand · '+format(s.eligibleShare??15)+'% eligible','The eligible fraction represents freight the proposed service could carry. Every tested hub receives an identical order list. Actual customer uptake and chilled loads need operator evidence.',[],'settings'),
    row(assumed,'Retail demand','Small-store mix',format(mix)+'% small · '+format(baseReceipt)+' pallets per average receipt','Small and medium stores use the midpoint of the respective Basel interview range. Low and high scenarios use 5 and 25 pallets per receipt. Larger branches can exceed the upper scenario.',[links.basel],'settings'),
    row(assumed,'Retail demand','Allocation to individual shops','50% equal · 40% allocated residents · 10% local activity','The model shares each quarter’s residents among local stores and allocates Seefeld to three nearby sites. Each POI is shared among three nearest stores with weights proportional to 1/(distance in metres + 150). These weights conserve the city total. No visitor counts or commercial contracts enter the weighting.',[links.population,links.osm]),
    row(calculated,'Retail demand','Eligible demand and daily orders',r?.demandEstimate?format(r.demandEstimate.eligible)+' expected / '+format(r.totalPallets)+' routed EUP per day':'Expected eligible volume and routed EUP per day','Gross demand is the assumed receipts per day × pallets per receipt × intensity at the store. Eligibility scales gross demand. The seeded order generator preserves each banner’s expected total to the nearest half pallet. The low–high range reflects alternative inputs.',[],'settings'),
    row(calculated,'Retail demand','Retailer grouping','Storefront banner groups','Coop City and named Coop outlets join Coop. The Migros outlet joins Migros. VOI and migrolino enter Other. Migros Logistics reports 6.1 million pallet departures per year across multiple Swiss businesses. Those departures serve as national context only.',[links.migros]),
    row(measured,'Mobility','Road traffic passages','81 complete sites · 153 directions · 24 local hours','City detectors counted motor vehicles on 17 Nov 2026. The 08:00–09:00 sum is 76,695 passages. One trip can pass multiple counters. The renderer matches 127 directional streams at 68 sites to street geometry.',[links.roads]),
    row(measured,'Mobility','Observed vehicle classes','Rosengartenbrücke · 7 lanes · provisional data','17 Nov 2026, 08:00–09:00. LiDAR recorded 2,980 cars, 549 vans, 149 goods trucks, 55 buses and 242 other vehicles. A body classification alone does not establish delivery purpose.',[links.classes]),
    row(assumed,'Mobility','Road animation','30 km/h off-peak assumption · sampled positions','Off-site vehicle types inherit that hour’s class proportions at Rosengartenbrücke. The road-time multiplier and directional corridor factors reduce speed and increase density at fixed hourly flow. Actual trajectories, queue lengths and signal phases are unknown.',[links.classes,links.osm]),
    row(measured,'Mobility','Directional car travel times','19 inbound corridors · minutes/trip','September 2025 weekdays. Compare the 07:00–08:00 or 17:00–18:00 median against 09:00–11:00 on the same corridor. Some off-peak congestion can persist. IQR is the middle half of observed journey times.',[links.gps,links.example]),
    row(calculated,'Mobility','Freight delay transfer',({am:'Morning peak',off:'Off-peak',pm:'Evening peak'})[s.period??'am']+' · road-time multiplier '+format(s.traffic??1)+'×','The model applies car peak/off-peak ratios to matched motor-route sections within 27 m and 30° of direction. The entire operating day uses the selected window as a stress test. Unmatched sections retain scenario speeds. Counts never determine speed.',[links.gps],'settings'),
    row(measured,'Mobility','Passenger train stop records',options.rail?format(options.rail.coverage.services)+' journeys · '+options.rail.coverage.lines+' service labels · 17 November 2026':'17 November 2026 · local Zürich time','The Swiss IST archive supplies SBB, SZU, SOB and Thurbo stop events. The replay distinguishes recorded, forecast and scheduled timing and excludes cancelled calls. City membership comes from the interpolated point and municipality boundary. The map and train list share the same service IDs and clock.',[['Swiss operating-day archives','https://data.opentransportdata.swiss/dataset/ist-daten-v2'],['Status codes and field definitions','https://opentransportdata.swiss/en/cookbook/historic-and-statistics-cookbook/actual-data/'],links.trains,links.osm]),
    row(measured,'Mapping','Street and terrain geometry','Directed drivable and bicycle networks in WGS84','Road directions and basic access come from OSM. Store entrance connectors and animated vehicle sizes are approximations. Footprints are mapped, with heights inferred where absent. The rail overview uses ©swisstopo SWISSIMAGE. Bore depth and geological conditions require separate data.',[links.osm,links.map,links.terrain,['swisstopo SWISSIMAGE','https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10']]),
    row(calculated,'Placement','Road access at each tunnel endpoint',access?'Origin '+format(access.origin.connectorKm)+' km · hub '+format(access.hub.connectorKm)+' km · limit '+format(access.hub.limitKm)+' km':'Select a design to see access distances','For a moved endpoint the model finds a connected, mode-accessible road node in the regional OpenStreetMap extract, then routes outward and back. The short approach from the parcel to that node is estimated. Fixed reference sites use their archived access. Designs shows the routing method and flags any access gap above the editable limit. Road access for heavy goods and loading still needs a site survey.',[links.regionalGraph,links.osm],'planner'),
    row(benchmark,'Placement','Hub search areas','Urdorf · Zürich Zentrum · Zürich Oerlikon','Federal planning sheet dated 25 Jun 2025. Urdorf requires about 15,000 m² of operational and traffic space. Oerlikon indicates about 11,000 m² plus potential site development. Zentrum envisages two sites around the rail tracks. The simulator evaluates individual sites. Land availability and an approved shaft are unverified.',[links.bav,links.status],'planner'),
    row(benchmark,'Placement','Tunnel shell benchmark','CHF 32 million/km · 2023 estimate','CST’s earlier engineering concept includes shell construction and excavated-material disposal. The separate reference connection allowance is about CHF 77 million per hub. Price levels, fit-out, geology and the subsequent cable design affect transferability.',[links.shell,links.redesign],'planner'),
    row(benchmark,'Placement','Hub construction benchmarks','Urban CHF 80.28m / 25,940 m² · rural CHF 89.50m / 30,281 m²','CST 2026 case-workbook rough gross-floor estimate, ±25%. Equivalent to about CHF 3,095/m² urban and CHF 2,956/m² rural. Land, logistics/conveyor equipment, charging and VAT are excluded.',[sheet('3_Hub_Space')],'planner'),
    row(benchmark,'Placement','Space rent benchmarks','CHF/m²/year · periphery 70–110 · edge 110–150 · inner city 150–260','The handbook’s Swiss asking-rent ranges are drawn from JLL / IMMOBILIA market data. They provide a starting range. An actual parcel requires a lease quote or independently verified land value.',[sheet('3_Hub_Space')],'planner'),
    row(assumed,'Placement','Operating-screen hub footprint','1,850 m² · 300 operating days/year','Default space rents are CHF 110/m²/year in Urdorf, 150 in Oerlikon and 205 in Zentrum. '+area,[sheet('3_Hub_Space')],'planner'),
    row(benchmark,'Routing and costs','Proposed freight conveyor','36 km/h · 1 EUP per carrier · 2 s launch interval','CST system parameters imply 1,800 carriers/hour/direction, up to case reference of 60,000 carriers/day systemwide. An EUP is a Euro-pallet equivalent. The proposed conveyor has no observed operating record.',[sheet('5_System'),links.status]),
    row(assumed,'Active vehicle settings','Freight shuttle and western approach',format(shuttle.capacity)+' EUP/carrier · '+format(shuttle.speed)+' km/h tunnel · '+format(s.trunkSpeed??54)+' km/h road','A two-second launch interval gives '+format(1800*shuttle.capacity)+' EUP/hour/direction at the selected payload. Changes to speed and handling affect arrival times and vehicle reuse. The road approach speed applies to direct trucks before they reach the urban network.',[sheet('5_System')],'settings'),
    row(assumed,'Routing and costs','Screening geography and release waves','39 km western road approach · 36 / 46 / 50 km tunnel','Default model distances go to Urdorf, Zentrum and Oerlikon respectively. Daily freight waves start 06:00, 08:30 and 10:45 at the western consolidation hub. Each end takes '+format(s.transferMinutes??12)+' minutes of handling. Direct trucks follow a cached OpenStreetMap route (42.86 km out, 42.44 km back). Costs and vehicle-km scale this geometry to the assumed 39 km each way. Moved facilities use the regional directed road network. An estimated connector is used where a mapped route is unavailable. You can replace tunnel alignments in Designs.',[sheet('5_System'),links.regional],'planner'),
    row(assumed,'Routing and costs','Delivery windows and tour constraints','3 release waves · '+format(s.shiftHours??8)+'-hour shift reuse limit','Modeled windows open 65–110 min after release, lasting 95–190 min. Truck, van and bike loading take 12 / 7 / 3 min; each stop adds 7 / 5 / 3 min plus 1.1 min/EUP. Another vehicle can be deployed if necessary. The screen excludes paid idle intervals, statutory breaks and individual loading-bay queues.',[],'settings'),
    row(benchmark,'Routing and costs','Truck and van rates','Electric truck CHF 1.23/km + 97.68/h · electric van CHF 0.48/km + 69.02/h','CST own-fleet rates, ex VAT, include driver costs. They apply to tour time and distance. The scenario labor multiplier changes the wage component. Estimated unit fuel or labor prices are not invoices.',[sheet('1_Road_Baseline'),sheet('2_Vehicle_Costs')],'settings'),
    row(assumed,'Routing and costs','Vehicle loading and mode assignment','Truck '+format(fleets.truck.capacity)+' EUP · van '+format(fleets.van.capacity)+' EUP · bike '+format(fleets.bike.capacity)+' EUP','Ambient goods use 120 kg/EUP. Bicycles carry decanted crates. Bicycles are considered for orders up to 1.5 EUP within 4.5 km and vans up to 2.5 EUP within 9 km. Remaining orders use trucks. Bicycle eligibility is capped by the scenario target of '+format(s.bikeShare??25)+'%.',[],'settings'),
    row(assumed,'Routing and costs','Travel and handling rates',[fleets.truck.speed,fleets.van.speed,fleets.bike.speed].map(format).join(' / ')+' km/h truck, van, bike · CHF 7.75/EUP reference handling','The active electric cargo bike uses CHF '+format(fleets.bike.kmRate)+'/km + '+format(fleets.bike.hourRate)+'/h. The hub transfer sum is an assumed figure for both transfers and unloading. The labor multiplier is '+format(s.wage??1)+'×. The case workbook separates handling market tariffs and full cost estimates.',[sheet('4_Handling'),sheet('2_Vehicle_Costs')],'settings'),
    row(assumed,'Routing and costs','Tunnel usage tariff','CHF '+format(s.tunnelTariff??s.tariff??3)+'/EUP','The operating comparison adds a user price for transport through the tunnel. The infrastructure comparison uses capital recovery and running costs to evaluate the cost of providing that transport.',[sheet('5_System')],'settings'),
    ...Object.entries(fleets).map(([id,a])=>row(assumed,'Active vehicle settings',id[0].toUpperCase()+id.slice(1)+' operating profile',format(a.capacity)+' EUP · '+format(a.speed)+' km/h · CHF '+format(a.kmRate)+'/km + CHF '+format(a.hourRate)+'/h','Current model inputs. The truck and van rates start from the 2026 case workbook; the bike rates, load and speed are modeling assumptions.',id==='bike'?[]:[sheet('2_Vehicle_Costs')],'settings')),
    row(calculated,'Routing and costs','Matched direct-road comparison','CHF/EUP · minutes · tours','Direct trucks and hub fleets start with the same released orders at the same peripheral origin. The full-road comparator is hypothetical for Coop. Its Hardfeld rail-and-truck operation already serves over 70 Zürich outlets. Establish actual mode mix before claiming avoided trips.',[links.coop]),
    row(calculated,'Routing and costs','Affordable main-haul charge',r?.selected?'CHF '+format(r.selected.ceiling)+'/EUP for '+r.selected.name:'CHF/EUP at road cost parity','Subtract the hub’s non-tunnel operating cost per delivered pallet from the direct-road cost per pallet. The result expresses customer-side affordability. A project-level capital budget requires independent throughput and financing assumptions.'),
    row(calculated,'Model checks','Neural cost surrogate',validation?format(validation.trainDays)+' simulated training days · '+format(validation.testDays)+' held out':'3,500 simulated training days · 800 held out','The model predicts simulated road cost. Space, handling and tariff use explicit formulas. Default estate held-out error is CHF '+format(validation?.mae??1.1268)+'/EUP and cheapest-hub agreement is '+format(100*(validation?.top1??.87375))+'%. An operational pilot is needed to validate it on invoices and manifests. New sites and geometries fall outside this model’s training scope.'),
  ];
}

function make(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function sourceNode(source) {
  if (source.workbook) {
    const ref = make('details', undefined, 'ev-reference');
    ref.append(make('summary', source.workbook), make('p','Local case pack → 2_Data_Pack → CST_Case_Data_Pack_START_Hack_2026_EN.xlsx → '+source.workbook+'.'));
    return ref;
  }
  const a = make('a', source[0]);
  a.href = source[1]; a.target = '_blank'; a.rel = 'noopener noreferrer';
  return a;
}
function appendRows(table, rows, options) {
  for (const entry of rows) {
    const tr = make('tr');
    const name = make('th');name.scope = 'row';
    name.append(make('small',entry.group),make('strong',entry.field),make('span',entry.kind,'ev-tag ev-tag-'+categories.indexOf(entry.kind)));
    const detail=make('td');
    detail.append(make('strong',entry.value),make('p',entry.note));
    const refs=make('div',undefined,'ev-refs');
    for(const source of entry.sources) refs.append(sourceNode(source));
    const handler=entry.edit==='settings'?options.onSettings:entry.edit==='planner'?options.onPlanner:null;
    if(handler) {
      const edit=make('button',entry.edit==='settings'?'Scenario controls':'Network planner','ev-edit');
      edit.type='button';edit.addEventListener('click',handler);refs.append(edit);
    }
    detail.append(refs);tr.append(name,detail);table.append(tr);
  }
}

function plannerRows(module, options) {
  const output=[];
  for(const [key, descriptor] of Object.entries(module?.PARAMETER_INFO||{})){
    const raw=options.plan?.params?.[key]??options.plan?.parameters?.[key]??descriptor.default;
    const val=typeof raw==='number'?format(raw):String(raw??'See planner');
    const kind=String(descriptor.kind??'').toLowerCase().includes('benchmark')?benchmark:assumed;
    const source=descriptor.url?[[descriptor.source||'Planning source',descriptor.url]]:[];
    output.push(row(kind,'Network planner',descriptor.label||key,val+' '+(descriptor.unit||''),descriptor.source||'Editable engineering or financing assumption.',source,'planner'));
  }
  for(const [key,descriptor] of Object.entries(module?.SITE_PARAMETER_INFO||{})){
    const sites=options.plan?.sites?.filter(s=>Number.isFinite(s[key]))||[];
    const value=sites.length?sites.map(s=>s.name+' '+format(s[key])).join(' · '):key==='rentPerM2'?'110 Urdorf · 150 Oerlikon · 205 Zentrum':key==='landPerM2'?'650 Urdorf · 1,400 urban':key==='buildPerM2'?'2,956 Urdorf · 3,095 urban':format(descriptor.default);
    const source=String(descriptor.source||'').includes('3_Hub_Space')?[sheet('3_Hub_Space')]:[];
    output.push(row(key==='buildPerM2'?benchmark:assumed,'Site editor',descriptor.label,value+' '+descriptor.unit,descriptor.source||'Editable parcel assumption.',source,'planner'));
  }
  if(module){
    output.push(row(calculated,'Network planner','Area, plot and finance','m² of floor and land · annual CHF · CHF/EUP','Required floor equals minimum support area plus staging allowance × daily EUP. Divide floor by coverage to size the plot. Owned buildings and equipment use annuities. Land incurs its real cost of capital. A leased site incurs rent and equipment costs. Tunnel costs use shared line volume, and hub costs use site volume.',[],'planner'));
    output.push(row(calculated,'Network planner','Candidate search and constraints','300 m grid · corridor-weighted, direct and user-drawn options','The A* grid search uses federal planning polygons and an editable outside-corridor premium. Site access uses a short connector to a cached street-network anchor. Feasibility tests cover floor area, on-time share, access and line throughput. Shaft engineering, building consent and local traffic impact require field validation.',[links.bav],'planner'));
  }
  return output;
}

export function renderEvidence(container, options = {}) {
  if (!container) return;
  const prev=instances.get(container);
  const state={category:prev?.category||'All',search:prev?.search||'',module:prev?.module||null};
  instances.set(container,state);
  container.replaceChildren();
  const root=make('section',undefined,'ev-register');
  root.setAttribute('aria-label','Evidence and assumptions register');
  const intro=make('p','Trace each input to a source, inspect the operating assumptions and open the controls for editable values.','ev-intro');
  const tools=make('div',undefined,'ev-tools');
  const filterLabel=make('label','Evidence type');
  const filter=make('select');filter.setAttribute('aria-label','Filter evidence type');
  for(const kind of ['All',...categories])filter.append(new Option(kind,kind));
  filter.value=state.category;filterLabel.append(filter);
  const searchLabel=make('label','Find an input');
  const search=make('input');search.type='search';search.placeholder='e.g. shaft, traffic, rent';search.value=state.search;search.setAttribute('aria-label','Search evidence register');searchLabel.append(search);
  tools.append(filterLabel,searchLabel);
  const count=make('small',undefined,'ev-count');count.setAttribute('aria-live','polite');
  const table=make('table',undefined,'ev-table');
  const thead=make('thead'),head=make('tr'),one=make('th','Input and evidence type'),two=make('th','Value, interpretation and source');
  one.scope=two.scope='col';head.append(one,two);thead.append(head);const body=make('tbody');table.append(thead,body);
  root.append(intro,tools,count,table);container.append(root);
  function draw() {
    const query=state.search.toLowerCase().trim();
    const all=[...getRows(options),...plannerRows(state.module,options)];
    const matches=all.filter(e=>(state.category==='All'||e.kind===state.category)&&
      (!query||[e.group,e.field,e.value,e.note,e.kind,...[...e.sources].map(s=>s.workbook||s[0])].join(' ').toLowerCase().includes(query)));
    count.textContent=matches.length+' of '+all.length+' entries';body.replaceChildren();appendRows(body,matches,options);
  }
  filter.onchange=()=>{state.category=filter.value;draw()};
  search.oninput=()=>{state.search=search.value;draw()};
  draw();
  const load=infrastructureModules['./infrastructure.js'];
  if(!state.module&&load)load().then(module=>{
    if(instances.get(container)!==state)return;
    state.module=module;draw();
  }).catch(()=>{});
}
