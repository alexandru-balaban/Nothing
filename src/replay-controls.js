import './replay-controls.css';

const mapViews = [
  ['city', 'City overview'],
  ['traffic', 'Road traffic'],
  ['rail', 'Passenger rail'],
  ['follow', 'Delivery vehicle'],
  ['tunnel', 'Freight tunnel'],
];

const inspectorPanels = [
  ['places', 'Store demand'],
  ['fleet', 'Delivery fleet'],
  ['trains', 'Passenger trains'],
];

function mountChoice(slot, labelText, choices, onChange) {
  const label = document.createElement('label');
  label.className = 'replay-choice';
  const name = document.createElement('span');
  name.textContent = labelText;
  const select = document.createElement('select');
  for (const [value, text] of choices) select.add(new Option(text, value));
  select.addEventListener('change', () => onChange(select.value));
  label.append(name, select);
  slot.replaceChildren(label);
  slot.classList.add('replay-choice-slot');
  return {
    setActive(value) {
      if (select.value !== value && choices.some(([key]) => key === value)) select.value = value;
    },
  };
}

export function mountReplayControls(headerNode, onSelectMode) {
  let slot = headerNode;
  if (headerNode.matches('.map-heading')) {
    slot = headerNode.querySelector('.view-tabs, .replay-choice-slot');
    if (!slot) slot = headerNode.appendChild(document.createElement('div'));
  }
  return mountChoice(slot, 'Map view', mapViews, onSelectMode);
}

export function mountReplayInspector(slot, onSelectSide) {
  return mountChoice(slot, 'Inspect', inspectorPanels, onSelectSide);
}
