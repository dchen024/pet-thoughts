// Shared house tasks, derived live from the shared world (hungry pets, messes), so every player sees the same list.
// Completing one (feeding, cleaning) broadcasts a toast to everyone.
import { SPECIES_EMOJI } from './pets.js';

const $ = (id) => document.getElementById(id);
const FEEDER = { dog: 'dog bowl 🦴', cat: 'cat bowl 🐟', bird: 'bird feeder 🌻', bee: 'nectar dish 🍯', bat: 'fruit hanger 🍌' };
const PLURAL = { dog: 'dogs', cat: 'cats', bird: 'birds', bee: 'bees', bat: 'bats' };

export function showToast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 4300);
}

export function createTasks(pets) {
  const box = $('tasks'), list = $('tasks-list'), count = $('tasks-count');
  box.classList.remove('hidden');
  box.querySelector('.tasks-head').addEventListener('click', () => box.classList.toggle('collapsed'));
  const shown = new Map(); // task id -> li

  function current() {
    const tasks = [];
    const hungry = {};
    for (const p of pets.pets.values()) if ((p.row.hunger ?? 0) >= 70) (hungry[p.row.species] ||= []).push(p.row.name);
    for (const [sp, names] of Object.entries(hungry)) tasks.push({ id: `feed:${sp}`, text: `${SPECIES_EMOJI[sp]} Feed ${names.join(', ')} at the ${FEEDER[sp]}` });
    for (const [id, m] of pets.messes) {
      const owner = pets.pets.get(m.row.pet_id)?.row.name ?? 'someone';
      tasks.push({ id: `mess:${id}`, text: `🧽 Clean up ${owner}'s ${m.row.kind === 'pee' ? 'pee 💦' : 'poop 💩'}` });
    }
    return tasks;
  }

  function render() {
    const tasks = current();
    const ids = new Set(tasks.map((t) => t.id));
    // finished tasks: strike through, then fade out
    for (const [id, li] of shown) if (!ids.has(id) && !li.classList.contains('done')) {
      li.classList.add('done');
      setTimeout(() => { li.remove(); shown.delete(id); }, 2200);
    }
    for (const t of tasks) {
      let li = shown.get(t.id);
      if (!li || li.classList.contains('done')) { li = document.createElement('li'); shown.set(t.id, li); list.appendChild(li); }
      li.textContent = t.text;
    }
    count.textContent = tasks.length || '✓';
    let calm = list.querySelector('.calm');
    if (!tasks.length && !calm) { calm = document.createElement('li'); calm.className = 'calm'; calm.textContent = 'All good: the pets are happy 🐾'; list.appendChild(calm); }
    if (tasks.length && calm) calm.remove();
  }
  setInterval(render, 700);
  render();

  return {
    // called by whoever completed something; returns the toast text to broadcast
    fed: (who, species, n) => `${who} fed the ${n === 1 ? species : PLURAL[species] ?? species} ${SPECIES_EMOJI[species] ?? ''} ✓`,
    cleaned: (who, messId) => {
      const m = pets.messes.get(messId);
      const owner = m ? pets.pets.get(m.row.pet_id)?.row.name : null;
      return `${who} cleaned up ${owner ? `${owner}'s` : 'a'} ${m?.row.kind === 'pee' ? 'pee 💦' : 'poop 💩'} ✓`;
    },
  };
}
