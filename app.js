(() => {
  'use strict';

  const DAY_MS = 86400000;
  const MIN_MS = 60000;
  const LEARN_AHEAD_MS = 20 * MIN_MS;
  const IS_APPLE = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');

  /* =======================================================
     MODULE 1: UTILITIES, SANITIZATION & RFC-4180 PARSER
     ======================================================= */
  const Utils = {
    uid(prefix = 'id') {
      if (crypto && crypto.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
      return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    },

    escapeHtml(str = '') {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    sanitizeHtml(html = '') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(String(html), 'text/html');
      doc.querySelectorAll('script, iframe, object, embed, style, link, meta').forEach(el => el.remove());
      doc.body.querySelectorAll('*').forEach(el => {
        for (const attr of [...el.attributes]) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim().toLowerCase();
          if (name.startsWith('on')) {
            el.removeAttribute(attr.name);
          } else if ((name === 'href' || name === 'src') && val.startsWith('javascript:')) {
            el.removeAttribute(attr.name);
          }
        }
      });
      return doc.body.innerHTML;
    },

    stripHtml(html = '') {
      const div = document.createElement('div');
      div.innerHTML = html;
      return (div.textContent || div.innerText || '').trim();
    },

    startOfToday(ts = Date.now()) {
      const d = new Date(ts);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    },

    dateKey(ts = Date.now()) {
      const d = new Date(ts);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    },

    formatInterval(minutes, isLearningStep = false) {
      if (minutes < 1) return '<1m';
      if (minutes < 60) {
        const m = Math.round(minutes);
        return isLearningStep ? `<${m}m` : `${m}m`;
      }
      const hours = minutes / 60;
      if (hours < 24) {
        const h = Math.round(hours);
        return isLearningStep ? `<${h}h` : `${h}h`;
      }
      const days = minutes / 1440;
      if (days < 30) return `${Math.round(days)}d`;
      if (days < 365) return `${(days / 30).toFixed(1).replace(/\.0$/, '')}mo`;
      return `${(days / 365).toFixed(1).replace(/\.0$/, '')}y`;
    },

    formatDue(card) {
      if (card.suspended) return '(Suspended)';
      if (card.buriedUntil && card.buriedUntil > Date.now()) return '(Buried)';
      if (card.state === 'new') return 'New';
      const diff = card.due - Date.now();
      if (diff <= 0) return Utils.dateKey(card.due);
      if (diff < DAY_MS) return `in ${Utils.formatInterval(diff / MIN_MS)}`;
      return Utils.dateKey(card.due);
    },

    parseTags(str = '') {
      return [...new Set(
        String(str)
          .split(/[,\s]+/)
          .map(t => t.trim().toLowerCase())
          .filter(Boolean)
      )];
    },

    parseSteps(stepsStr = '1 10') {
      const nums = String(stepsStr)
        .split(/[\s,;]+/)
        .map(v => parseFloat(v))
        .filter(n => Number.isFinite(n) && n > 0);
      return nums.length ? nums : [1, 10];
    },

    getClozeNumbers(text = '') {
      const re = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;
      const set = new Set();
      let m;
      while ((m = re.exec(text)) !== null) {
        set.add(parseInt(m[1], 10));
      }
      return [...set].sort((a, b) => a - b);
    },

    renderCloze(html = '', targetOrd = 1, reveal = false) {
      const re = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;
      return html.replace(re, (_, numStr, answer, hint) => {
        const num = parseInt(numStr, 10);
        if (num !== targetOrd) return answer;
        if (reveal) return `<span class="cloze-answer">${answer}</span>`;
        return `<span class="cloze-blank">[${hint ? hint : '...'}]</span>`;
      });
    },

    downloadFile(content, filename, mime = 'application/json') {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    },

    /** Full RFC-4180 multi-line delimited parser (handles newlines & quotes inside fields) */
    parseDelimited(text, delimiter = ',') {
      const rows = [];
      let row = [];
      let field = '';
      let inQuotes = false;

      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
          if (ch === '"') {
            if (text[i + 1] === '"') {
              field += '"';
              i++;
            } else {
              inQuotes = false;
            }
          } else {
            field += ch;
          }
        } else {
          if (ch === '"' && field === '') {
            inQuotes = true;
          } else if (ch === delimiter) {
            row.push(field);
            field = '';
          } else if (ch === '\r') {
            if (text[i + 1] === '\n') i++;
            row.push(field);
            if (row.some(c => c.trim() !== '')) rows.push(row);
            row = [];
            field = '';
          } else if (ch === '\n') {
            row.push(field);
            if (row.some(c => c.trim() !== '')) rows.push(row);
            row = [];
            field = '';
          } else {
            field += ch;
          }
        }
      }
      if (field !== '' || row.length > 0) {
        row.push(field);
        if (row.some(c => c.trim() !== '')) rows.push(row);
      }
      return rows;
    },

    toCSVCell(val = '') {
      const s = String(val).replace(/\r?\n/g, ' ');
      if (/[",;\t\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    },

    deckNameFromFilename(filename = '') {
      return filename
        .replace(/\.[^.]+$/, '')
        .replace(/[_]+/g, ' ')
        .trim() || 'Imported Deck';
    }
  };

  /* =======================================================
     MODULE 2: INDEXEDDB STORAGE (100% COMPATIBLE)
     ======================================================= */
  const DB = {
    name: 'FlashCardsAnkiDB',
    version: 1,
    db: null,

    async open() {
      if (this.db) return this.db;
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(this.name, this.version);
        req.onupgradeneeded = e => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains('decks')) {
            db.createObjectStore('decks', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('notes')) {
            db.createObjectStore('notes', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('cards')) {
            const cards = db.createObjectStore('cards', { keyPath: 'id' });
            cards.createIndex('noteId', 'noteId', { unique: false });
            cards.createIndex('deckId', 'deckId', { unique: false });
            cards.createIndex('due', 'due', { unique: false });
          }
          if (!db.objectStoreNames.contains('reviews')) {
            const rev = db.createObjectStore('reviews', { keyPath: 'id' });
            rev.createIndex('timestamp', 'timestamp', { unique: false });
          }
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('meta', { keyPath: 'key' });
          }
        };
        req.onsuccess = () => {
          this.db = req.result;
          resolve(this.db);
        };
        req.onerror = () => reject(req.error);
      });
    },

    async getAll(storeName) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    },

    async put(storeName, value) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(value);
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => reject(tx.error);
      });
    },

    async putMany(storeName, items) {
      if (!items.length) return;
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        items.forEach(item => store.put(item));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },

    async remove(storeName, key) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },

    async clear(storeName) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },

    async getMeta(key, fallback = null) {
      try {
        const db = await this.open();
        return new Promise(resolve => {
          const tx = db.transaction('meta', 'readonly');
          const req = tx.objectStore('meta').get(key);
          req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
          req.onerror = () => resolve(fallback);
        });
      } catch (_) {
        return fallback;
      }
    },

    async setMeta(key, value) {
      return this.put('meta', { key, value });
    }
  };

  /* =======================================================
     MODULE 3: SM-2 SCHEDULER (ANKI-STYLE)
     ======================================================= */
  const SM2 = {
    defaultSettings() {
      return {
        newPerDay: 20,
        maxReviews: 200,
        steps: '1 10',
        easeFactor: 2.5,
        graduatingInterval: 1,
        easyInterval: 4
      };
    },

    schedule(card, settings, rating, now = Date.now()) {
      const s = { ...this.defaultSettings(), ...(settings || {}) };
      const steps = Utils.parseSteps(s.steps);
      const next = { ...card };
      let intervalMinutes = 1;
      let isLearningStep = false;

      const state = card.state || 'new';
      const ease = card.ease || s.easeFactor || 2.5;
      const intervalDays = card.interval || 0;
      const step = card.step || 0;

      if (state === 'new' || state === 'learning') {
        if (rating === 1) {
          next.state = 'learning';
          next.step = 0;
          intervalMinutes = steps[0];
          isLearningStep = true;
          next.due = now + intervalMinutes * MIN_MS;
        } else if (rating === 2) {
          next.state = 'learning';
          next.step = step;
          const cur = steps[Math.min(step, steps.length - 1)];
          const nxt = step + 1 < steps.length ? steps[step + 1] : cur * 2;
          intervalMinutes = Math.round((cur + nxt) / 2);
          isLearningStep = true;
          next.due = now + intervalMinutes * MIN_MS;
        } else if (rating === 3) {
          if (step + 1 < steps.length) {
            next.state = 'learning';
            next.step = step + 1;
            intervalMinutes = steps[next.step];
            isLearningStep = true;
            next.due = now + intervalMinutes * MIN_MS;
          } else {
            next.state = 'review';
            next.step = 0;
            next.interval = s.graduatingInterval;
            next.ease = ease;
            intervalMinutes = next.interval * 1440;
            next.due = now + next.interval * DAY_MS;
          }
        } else {
          next.state = 'review';
          next.step = 0;
          next.interval = s.easyInterval;
          next.ease = ease;
          intervalMinutes = next.interval * 1440;
          next.due = now + next.interval * DAY_MS;
        }
      } else if (state === 'relearning') {
        if (rating === 1) {
          next.state = 'relearning';
          next.step = 0;
          intervalMinutes = steps[0];
          isLearningStep = true;
          next.due = now + intervalMinutes * MIN_MS;
        } else if (rating === 2) {
          next.state = 'relearning';
          next.step = step;
          const cur = steps[Math.min(step, steps.length - 1)];
          const nxt = step + 1 < steps.length ? steps[step + 1] : cur * 2;
          intervalMinutes = Math.round((cur + nxt) / 2);
          isLearningStep = true;
          next.due = now + intervalMinutes * MIN_MS;
        } else if (rating === 3) {
          if (step + 1 < steps.length) {
            next.state = 'relearning';
            next.step = step + 1;
            intervalMinutes = steps[next.step];
            isLearningStep = true;
            next.due = now + intervalMinutes * MIN_MS;
          } else {
            next.state = 'review';
            next.step = 0;
            next.interval = Math.max(1, intervalDays);
            intervalMinutes = next.interval * 1440;
            next.due = now + next.interval * DAY_MS;
          }
        } else {
          next.state = 'review';
          next.step = 0;
          next.interval = Math.max(intervalDays + 1, s.easyInterval);
          intervalMinutes = next.interval * 1440;
          next.due = now + next.interval * DAY_MS;
        }
      } else {
        if (rating === 1) {
          next.state = 'relearning';
          next.step = 0;
          next.lapses = (next.lapses || 0) + 1;
          next.ease = Math.max(1.3, +(ease - 0.2).toFixed(2));
          next.interval = Math.max(1, Math.round(intervalDays * 0.5));
          intervalMinutes = steps[0];
          isLearningStep = true;
          next.due = now + intervalMinutes * MIN_MS;
        } else if (rating === 2) {
          next.state = 'review';
          next.ease = Math.max(1.3, +(ease - 0.15).toFixed(2));
          next.interval = Math.max(intervalDays + 1, Math.round(intervalDays * 1.2));
          intervalMinutes = next.interval * 1440;
          next.due = now + next.interval * DAY_MS;
        } else if (rating === 3) {
          next.state = 'review';
          next.ease = ease;
          next.interval = Math.max(intervalDays + 1, Math.round(intervalDays * ease));
          intervalMinutes = next.interval * 1440;
          next.due = now + next.interval * DAY_MS;
        } else {
          next.state = 'review';
          next.ease = +(ease + 0.15).toFixed(2);
          next.interval = Math.max(intervalDays + 1, Math.round(intervalDays * ease * 1.3));
          intervalMinutes = next.interval * 1440;
          next.due = now + next.interval * DAY_MS;
        }
      }

      next.reps = (card.reps || 0) + 1;
      return {
        card: next,
        label: Utils.formatInterval(intervalMinutes, isLearningStep),
        intervalMinutes
      };
    }
  };

  /* =======================================================
     MODULE 4: APP STATE (STORE)
     ======================================================= */
  const Store = {
    decks: [],
    notes: [],
    cards: [],
    reviews: [],
    collapsedDecks: new Set(),
    hasUnsyncedChanges: false,

    markDirty() {
      this.hasUnsyncedChanges = true;
      const syncBtn = document.getElementById('btnTopSync');
      if (syncBtn) syncBtn.classList.add('has-changes');
    },

    clearDirty() {
      this.hasUnsyncedChanges = false;
      const syncBtn = document.getElementById('btnTopSync');
      if (syncBtn) syncBtn.classList.remove('has-changes');
    },

    async loadAll() {
      await DB.open();
      [this.decks, this.notes, this.cards, this.reviews] = await Promise.all([
        DB.getAll('decks'),
        DB.getAll('notes'),
        DB.getAll('cards'),
        DB.getAll('reviews')
      ]);

      if (!this.decks.length) {
        await this.seedStarterData();
      } else {
        for (const d of [...this.decks]) {
          if (d.name.includes('::')) await this.ensureDeck(d.name);
        }
      }
    },

    async seedStarterData() {
      const defaultDeck = await this.ensureDeck('Default');
      const chemOrganic = await this.ensureDeck('Chemistry::Organic');
      await this.createNote({
        deckId: defaultDeck.id,
        type: 'basic',
        front: '12×17',
        back: '204',
        tags: ['math']
      });
      await this.createNote({
        deckId: chemOrganic.id,
        type: 'cloze',
        front: 'General formula for alkanes: {{c1::C<sub>n</sub>H<sub>2n+2</sub>::formula}}',
        back: 'Saturated hydrocarbons',
        tags: ['alkanes']
      });
    },

    getDeckById(id) {
      return this.decks.find(d => d.id === id);
    },

    getDeckByName(name) {
      const norm = name.trim().toLowerCase();
      return this.decks.find(d => d.name.trim().toLowerCase() === norm);
    },

    getNoteById(id) {
      return this.notes.find(n => n.id === id);
    },

    isCardAvailable(card, now = Date.now()) {
      if (card.suspended) return false;
      if (card.buriedUntil && card.buriedUntil > now) return false;
      return true;
    },

    getDescendantDeckIds(deckId) {
      const target = this.getDeckById(deckId);
      if (!target) return [deckId];
      const prefix = target.name + '::';
      return this.decks
        .filter(d => d.id === deckId || d.name.startsWith(prefix))
        .map(d => d.id);
    },

    async ensureDeck(name, customSettings = null) {
      const parts = String(name)
        .split('::')
        .map(p => p.trim())
        .filter(Boolean);
      if (!parts.length) return null;

      let lastDeck = null;
      const toCreate = [];
      for (let i = 1; i <= parts.length; i++) {
        const fullName = parts.slice(0, i).join('::');
        let existing = this.getDeckByName(fullName);
        if (!existing) {
          existing = {
            id: Utils.uid('deck'),
            name: fullName,
            settings: i === parts.length && customSettings
              ? { ...SM2.defaultSettings(), ...customSettings }
              : SM2.defaultSettings(),
            createdAt: Date.now()
          };
          this.decks.push(existing);
          toCreate.push(existing);
        }
        lastDeck = existing;
      }
      if (toCreate.length) {
        await DB.putMany('decks', toCreate);
        this.markDirty();
      }
      return lastDeck;
    },

    async renameDeck(deckId, newName) {
      const deck = this.getDeckById(deckId);
      if (!deck) return;
      const parts = String(newName)
        .split('::')
        .map(p => p.trim())
        .filter(Boolean);
      if (!parts.length) return;
      const clean = parts.join('::');

      if (parts.length > 1) {
        await this.ensureDeck(parts.slice(0, -1).join('::'));
      }

      const oldPrefix = deck.name + '::';
      const toUpdate = [];
      for (const d of this.decks) {
        if (d.id === deck.id) {
          d.name = clean;
          toUpdate.push(d);
        } else if (d.name.startsWith(oldPrefix)) {
          d.name = clean + '::' + d.name.slice(oldPrefix.length);
          toUpdate.push(d);
        }
      }
      await DB.putMany('decks', toUpdate);
      this.markDirty();
    },

    async deleteDeckCascade(deckId) {
      const ids = new Set(this.getDescendantDeckIds(deckId));
      const notesToDel = this.notes.filter(n => ids.has(n.deckId)).map(n => n.id);
      const cardsToDel = this.cards.filter(c => ids.has(c.deckId)).map(c => c.id);
      const delCardSet = new Set(cardsToDel);

      for (const id of ids) await DB.remove('decks', id);
      for (const id of notesToDel) await DB.remove('notes', id);
      for (const id of cardsToDel) await DB.remove('cards', id);

      this.decks = this.decks.filter(d => !ids.has(d.id));
      this.notes = this.notes.filter(n => !ids.has(n.deckId));
      this.cards = this.cards.filter(c => !ids.has(c.deckId));

      if (ids.has(DecksView.overviewDeckId)) DecksView.overviewDeckId = null;
      if (ids.has(DecksView.selectedDeckId)) DecksView.selectedDeckId = null;
      if (ids.has(StudyView.deckId)) StudyView.deckId = null;
      StudyView.purgeUndoForCards(delCardSet);

      this.markDirty();
    },

    buildCardsForNote(note, existingCards = []) {
      const deck = this.getDeckById(note.deckId);
      const defaultEase = (deck && deck.settings && deck.settings.easeFactor) || 2.5;
      let ords = [0];
      if (note.type === 'reverse') ords = [0, 1];
      if (note.type === 'cloze') {
        const nums = Utils.getClozeNumbers(note.front);
        ords = nums.length ? nums : [1];
      }

      const byOrd = new Map(existingCards.map(c => [c.ord, c]));
      const kept = [];
      const removed = [];

      for (const ord of ords) {
        if (byOrd.has(ord)) {
          const c = byOrd.get(ord);
          c.deckId = note.deckId;
          kept.push(c);
          byOrd.delete(ord);
        } else {
          kept.push({
            id: Utils.uid('card'),
            noteId: note.id,
            deckId: note.deckId,
            ord,
            state: 'new',
            step: 0,
            due: Date.now(),
            interval: 0,
            ease: defaultEase,
            reps: 0,
            lapses: 0,
            flag: 0,
            suspended: false,
            buriedUntil: 0,
            createdAt: Date.now()
          });
        }
      }
      for (const leftover of byOrd.values()) removed.push(leftover);
      return { kept, removed };
    },

    async createNote({ deckId, type, front, back, tags = [] }) {
      const note = {
        id: Utils.uid('note'),
        deckId,
        type,
        front: Utils.sanitizeHtml(front),
        back: Utils.sanitizeHtml(back),
        tags,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      const { kept } = this.buildCardsForNote(note, []);
      await DB.put('notes', note);
      await DB.putMany('cards', kept);
      this.notes.push(note);
      this.cards.push(...kept);
      this.markDirty();
      return note;
    },

    /** Fast batch note creation for importing large flashcard files */
    async createNotesBatch(items) {
      if (!items.length) return 0;
      const newNotes = [];
      const newCards = [];
      const now = Date.now();
      items.forEach((item, idx) => {
        const note = {
          id: Utils.uid('note'),
          deckId: item.deckId,
          type: item.type || 'basic',
          front: Utils.sanitizeHtml(item.front),
          back: Utils.sanitizeHtml(item.back || ''),
          tags: item.tags || [],
          createdAt: now + idx,
          updatedAt: now + idx
        };
        const { kept } = this.buildCardsForNote(note, []);
        newNotes.push(note);
        newCards.push(...kept);
      });
      await DB.putMany('notes', newNotes);
      await DB.putMany('cards', newCards);
      this.notes.push(...newNotes);
      this.cards.push(...newCards);
      this.markDirty();
      return newNotes.length;
    },

    async updateNote(noteId, patch) {
      const note = this.getNoteById(noteId);
      if (!note) return;
      const sanitized = { ...patch };
      if (typeof sanitized.front === 'string') sanitized.front = Utils.sanitizeHtml(sanitized.front);
      if (typeof sanitized.back === 'string') sanitized.back = Utils.sanitizeHtml(sanitized.back);

      Object.assign(note, sanitized, { updatedAt: Date.now() });
      const existing = this.cards.filter(c => c.noteId === noteId);
      const { kept, removed } = this.buildCardsForNote(note, existing);

      await DB.put('notes', note);
      await DB.putMany('cards', kept);
      for (const r of removed) await DB.remove('cards', r.id);

      const remIds = new Set(removed.map(r => r.id));
      const keptIds = new Set(kept.map(k => k.id));
      this.cards = this.cards.filter(c => !remIds.has(c.id) && !keptIds.has(c.id)).concat(kept);
      StudyView.purgeUndoForCards(remIds);
      this.markDirty();
      return note;
    },

    async deleteNote(noteId) {
      const cardIds = this.cards.filter(c => c.noteId === noteId).map(c => c.id);
      await this.deleteCards(cardIds);
    },

    async deleteCards(cardIds) {
      const idSet = new Set(cardIds);
      const affectedNotes = new Set(this.cards.filter(c => idSet.has(c.id)).map(c => c.noteId));
      for (const id of idSet) await DB.remove('cards', id);
      this.cards = this.cards.filter(c => !idSet.has(c.id));

      for (const noteId of affectedNotes) {
        if (!this.cards.some(c => c.noteId === noteId)) {
          await DB.remove('notes', noteId);
          this.notes = this.notes.filter(n => n.id !== noteId);
        }
      }
      StudyView.purgeUndoForCards(idSet);
      this.markDirty();
    },

    getTodayStatsForDecks(deckIds) {
      const idSet = new Set(deckIds);
      const start = Utils.startOfToday();
      let newSeen = 0;
      let reviewsSeen = 0;
      for (const r of this.reviews) {
        if (r.timestamp >= start && idSet.has(r.deckId)) {
          if (r.kind === 'new') newSeen++;
          if (r.kind === 'review') reviewsSeen++;
        }
      }
      return { newSeen, reviewsSeen };
    },

    getDeckCounts(deckId) {
      const deck = this.getDeckById(deckId);
      const s = { ...SM2.defaultSettings(), ...(deck ? deck.settings : {}) };
      const ids = this.getDescendantDeckIds(deckId);
      const idSet = new Set(ids);
      const now = Date.now();
      const today = this.getTodayStatsForDecks(ids);

      let newAvail = 0;
      let learnDue = 0;
      let reviewDue = 0;

      for (const c of this.cards) {
        if (!idSet.has(c.deckId) || !this.isCardAvailable(c, now)) continue;
        if (c.state === 'new') newAvail++;
        else if ((c.state === 'learning' || c.state === 'relearning') && c.due <= now + LEARN_AHEAD_MS) {
          learnDue++;
        } else if (c.state === 'review' && c.due <= now) {
          reviewDue++;
        }
      }

      const newLimitLeft = Math.max(0, s.newPerDay - today.newSeen);
      const revLimitLeft = Math.max(0, s.maxReviews - today.reviewsSeen);

      return {
        newCount: Math.min(newAvail, newLimitLeft),
        learnCount: learnDue,
        reviewCount: Math.min(reviewDue, revLimitLeft)
      };
    }
  };

  /* =======================================================
     MODULE 5: UI HELPERS, MENUS & NAVIGATION
     ======================================================= */
  const UI = {
    currentView: 'decks',
    zoomLevel: 1,

    applyPlatformShortcutLabels() {
      if (!IS_APPLE) return;
      document.querySelectorAll('[data-kbd]').forEach(el => {
        el.textContent = el.dataset.kbd.replace(/^mod\+/, '⌘');
      });
    },

    toast(msg, type = 'info') {
      const wrap = document.getElementById('toastContainer');
      const el = document.createElement('div');
      el.className = `toast ${type}`;
      el.textContent = msg;
      wrap.appendChild(el);
      setTimeout(() => el.remove(), 3200);
    },

    openModal(id) {
      this.closeAllPopovers();
      document.getElementById(id).classList.remove('hidden');
    },

    closeModal(id) {
      document.getElementById(id).classList.add('hidden');
    },

    hasOpenModal() {
      return Boolean(document.querySelector('.modal-backdrop:not(.hidden)'));
    },

    closeSidebar() {
      document.getElementById('browserSidebar').classList.remove('open');
      document.getElementById('sidebarBackdrop').classList.add('hidden');
    },

    openSidebar() {
      document.getElementById('browserSidebar').classList.add('open');
      document.getElementById('sidebarBackdrop').classList.remove('hidden');
    },

    closeAllPopovers() {
      document.querySelectorAll('.menu-item.open').forEach(el => {
        el.classList.remove('open');
        const btn = el.querySelector('.menu-trigger');
        if (btn) btn.setAttribute('aria-expanded', 'false');
        const dd = el.querySelector('.menu-dropdown');
        if (dd) dd.classList.add('hidden');
      });
      document.getElementById('deckGearMenu').classList.add('hidden');
      document.getElementById('studyMoreMenu').classList.add('hidden');
      const moreBtn = document.getElementById('btnStudyMore');
      if (moreBtn) moreBtn.setAttribute('aria-expanded', 'false');
    },

    showView(name, { pushHistory = true } = {}) {
      this.closeAllPopovers();
      this.closeSidebar();

      if (pushHistory && name !== this.currentView) {
        try {
          history.pushState({ view: name, deckId: DecksView.overviewDeckId || StudyView.deckId || null }, '');
        } catch (_) {}
      }

      this.currentView = name;
      document.body.classList.toggle('mode-study', name === 'study');

      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      const target = document.getElementById(`view-${name}`);
      if (target) target.classList.add('active');

      document.querySelectorAll('.toolbar-link').forEach(b => {
        const nav = b.dataset.nav;
        const active = nav === name || (name === 'overview' && nav === 'decks') || (name === 'study' && nav === 'decks');
        b.classList.toggle('active', active);
      });

      if (name === 'decks') DecksView.render();
      if (name === 'browser') BrowserView.render();
      if (name === 'stats') StatsView.render();
    },

    fillDeckSelect(selectEl, includeAll = false, selectedId = '', extraFirstOption = null) {
      if (!selectEl) return;
      const sorted = [...Store.decks].sort((a, b) => a.name.localeCompare(b.name, 'en'));
      let html = '';
      if (extraFirstOption) {
        html += `<option value="${Utils.escapeHtml(extraFirstOption.value)}">${Utils.escapeHtml(extraFirstOption.label)}</option>`;
      }
      if (includeAll) html += '<option value="">All decks</option>';
      html += sorted
        .map(d => `<option value="${d.id}" ${d.id === selectedId ? 'selected' : ''}>${Utils.escapeHtml(d.name)}</option>`)
        .join('');
      selectEl.innerHTML = html;
    },

    setZoom(level) {
      this.zoomLevel = Math.max(0.7, Math.min(1.6, +level.toFixed(2)));
      document.documentElement.style.setProperty('--zoom', String(this.zoomLevel));
    },

    async initTheme() {
      const saved = await DB.getMeta('theme', 'light');
      document.documentElement.setAttribute('data-theme', saved);
      this.updateThemeMenuLabel(saved);
    },

    updateThemeMenuLabel(theme) {
      const btn = document.getElementById('menuTheme');
      if (btn) btn.textContent = theme === 'dark' ? '✓ Night Mode' : 'Night Mode';
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', theme === 'dark' ? '#242424' : '#f5f5f5');
    },

    async toggleTheme() {
      const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', cur);
      this.updateThemeMenuLabel(cur);
      await DB.setMeta('theme', cur);
      if (this.currentView === 'stats') StatsView.render();
    }
  };

  /* =======================================================
     MODULE 6: DECKS VIEW & OVERVIEW VIEW
     ======================================================= */
  const DecksView = {
    editingDeckId: null,
    settingsDeckId: null,
    gearDeckId: null,
    overviewDeckId: null,
    selectedDeckId: null,

    render() {
      const list = document.getElementById('deckList');
      const empty = document.getElementById('decksEmpty');
      if (!Store.decks.length) {
        list.innerHTML = '';
        empty.classList.remove('hidden');
      } else {
        empty.classList.add('hidden');
        const sorted = [...Store.decks].sort((a, b) => a.name.localeCompare(b.name, 'en'));
        const hasChildren = name => sorted.some(d => d.name.startsWith(name + '::'));

        const visible = sorted.filter(d => {
          const parts = d.name.split('::');
          for (let i = 1; i < parts.length; i++) {
            const ancestor = parts.slice(0, i).join('::');
            if (Store.collapsedDecks.has(ancestor)) return false;
          }
          return true;
        });

        list.innerHTML = visible
          .map(d => {
            const parts = d.name.split('::');
            const depth = parts.length - 1;
            const shortName = parts[parts.length - 1];
            const counts = Store.getDeckCounts(d.id);
            const parent = hasChildren(d.name);
            const isCollapsed = Store.collapsedDecks.has(d.name);
            const isSelected = this.selectedDeckId === d.id ? 'selected' : '';

            return `
              <div class="deck-row ${isSelected}" data-row-id="${d.id}">
                <div class="deck-title-cell" style="padding-left: ${depth * 20}px">
                  <button type="button" class="deck-toggle ${parent ? '' : 'placeholder'}" data-action="toggle" data-name="${Utils.escapeHtml(d.name)}" title="Expand/collapse">
                    ${isCollapsed ? '+' : '−'}
                  </button>
                  <button type="button" class="deck-name-btn" data-action="open" data-id="${d.id}" title="${Utils.escapeHtml(d.name)}">
                    ${Utils.escapeHtml(shortName)}
                  </button>
                </div>
                <div class="deck-num cnt-new ${counts.newCount ? '' : 'cnt-zero'}">${counts.newCount}</div>
                <div class="deck-num cnt-learn ${counts.learnCount ? '' : 'cnt-zero'}">${counts.learnCount}</div>
                <div class="deck-num cnt-due ${counts.reviewCount ? '' : 'cnt-zero'}">${counts.reviewCount}</div>
                <div class="deck-gear-cell">
                  <button type="button" class="deck-gear-btn" data-action="gear" data-id="${d.id}" title="Deck actions" aria-label="Deck actions">⚙</button>
                </div>
              </div>
            `;
          })
          .join('');
      }

      this.renderTodaySummary();
    },

    renderTodaySummary() {
      const start = Utils.startOfToday();
      const todayRevs = Store.reviews.filter(r => r.timestamp >= start);
      const count = todayRevs.length;
      const totalMs = todayRevs.reduce((acc, r) => acc + (r.durationMs || 5000), 0);
      const mins = totalMs / 60000;
      const minsLabel = mins < 1 ? `${Math.round(totalMs / 1000)} seconds` : `${mins.toFixed(1).replace(/\.0$/, '')} minutes`;
      const secPerCard = count ? (totalMs / 1000 / count).toFixed(1) : '0';
      const text = count
        ? `Studied ${count} ${count === 1 ? 'card' : 'cards'} in ${minsLabel} today (${secPerCard}s/card)`
        : 'Studied 0 cards in 0 seconds today';
      document.getElementById('todaySummary').textContent = text;
    },

    openOverview(deckId, opts = {}) {
      const deck = Store.getDeckById(deckId);
      if (!deck) return UI.showView('decks', opts);
      this.overviewDeckId = deckId;
      this.selectedDeckId = deckId;
      const counts = Store.getDeckCounts(deckId);
      document.getElementById('overviewDeckTitle').textContent = deck.name;
      document.getElementById('ovNew').textContent = counts.newCount;
      document.getElementById('ovLearn').textContent = counts.learnCount;
      document.getElementById('ovDue').textContent = counts.reviewCount;

      const totalDue = counts.newCount + counts.learnCount + counts.reviewCount;
      document.getElementById('overviewActiveBody').classList.toggle('hidden', totalDue === 0);
      document.getElementById('overviewDoneBody').classList.toggle('hidden', totalDue > 0);
      UI.showView('overview', opts);
    },

    openGearMenu(deckId, anchorBtn) {
      UI.closeAllPopovers();
      this.gearDeckId = deckId;
      this.selectedDeckId = deckId;
      const menu = document.getElementById('deckGearMenu');
      menu.style.visibility = 'hidden';
      menu.classList.remove('hidden');

      const rect = anchorBtn.getBoundingClientRect();
      const menuW = menu.offsetWidth || 190;
      const menuH = menu.offsetHeight || 240;

      const left = Math.min(window.innerWidth - menuW - 8, Math.max(8, rect.right - menuW));
      const spaceBelow = window.innerHeight - rect.bottom;
      const top = spaceBelow >= menuH + 10
        ? rect.bottom + 4
        : Math.max(8, rect.top - menuH - 4);

      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
      menu.style.visibility = '';
    },

    openCreateModal() {
      this.editingDeckId = null;
      document.getElementById('modalDeckTitle').textContent = 'Create Deck';
      document.getElementById('deckNameInput').value = '';
      UI.openModal('modalDeck');
      setTimeout(() => document.getElementById('deckNameInput').focus(), 40);
    },

    openRenameModal(deckId) {
      const deck = Store.getDeckById(deckId);
      if (!deck) return;
      this.editingDeckId = deckId;
      document.getElementById('modalDeckTitle').textContent = 'Rename Deck';
      document.getElementById('deckNameInput').value = deck.name;
      UI.openModal('modalDeck');
      setTimeout(() => {
        const input = document.getElementById('deckNameInput');
        input.focus();
        input.select();
      }, 40);
    },

    async saveDeck() {
      const name = document.getElementById('deckNameInput').value.trim();
      if (!name) return UI.toast('Please enter a deck name', 'error');

      if (this.editingDeckId) {
        await Store.renameDeck(this.editingDeckId, name);
        UI.toast('Deck renamed');
      } else {
        await Store.ensureDeck(name);
        UI.toast('Deck created');
      }
      UI.closeModal('modalDeck');
      if (UI.currentView === 'overview' && this.overviewDeckId) {
        this.openOverview(this.overviewDeckId, { pushHistory: false });
      } else {
        this.render();
      }
    },

    openSettings(deckId) {
      const deck = Store.getDeckById(deckId);
      if (!deck) return;
      this.settingsDeckId = deckId;
      const s = { ...SM2.defaultSettings(), ...(deck.settings || {}) };
      document.getElementById('modalDeckSettingsTitle').textContent = `Options — ${deck.name}`;
      document.getElementById('setNewPerDay').value = s.newPerDay;
      document.getElementById('setMaxReviews').value = s.maxReviews;
      document.getElementById('setSteps').value = s.steps;
      document.getElementById('setEase').value = Math.round(s.easeFactor * 100);
      document.getElementById('setGraduating').value = s.graduatingInterval;
      document.getElementById('setEasyInt').value = s.easyInterval;
      UI.openModal('modalDeckSettings');
    },

    async saveSettings() {
      const deck = Store.getDeckById(this.settingsDeckId);
      if (!deck) return;
      const newPerDayRaw = parseInt(document.getElementById('setNewPerDay').value, 10);
      const maxRevRaw = parseInt(document.getElementById('setMaxReviews').value, 10);
      const easeRaw = parseFloat(document.getElementById('setEase').value);
      const gradRaw = parseInt(document.getElementById('setGraduating').value, 10);
      const easyRaw = parseInt(document.getElementById('setEasyInt').value, 10);

      deck.settings = {
        newPerDay: Number.isNaN(newPerDayRaw) ? 20 : Math.max(0, newPerDayRaw),
        maxReviews: Number.isNaN(maxRevRaw) ? 200 : Math.max(0, maxRevRaw),
        steps: document.getElementById('setSteps').value.trim() || '1 10',
        easeFactor: Number.isNaN(easeRaw) ? 2.5 : Math.max(1.3, easeRaw / 100),
        graduatingInterval: Number.isNaN(gradRaw) ? 1 : Math.max(1, gradRaw),
        easyInterval: Number.isNaN(easyRaw) ? 4 : Math.max(1, easyRaw)
      };
      await DB.put('decks', deck);
      Store.markDirty();
      UI.closeModal('modalDeckSettings');
      UI.toast('Options saved');

      if (UI.currentView === 'overview' && this.overviewDeckId) {
        this.openOverview(this.overviewDeckId, { pushHistory: false });
      } else if (UI.currentView === 'study') {
        StudyView.refreshCurrent();
      } else {
        this.render();
      }
    }
  };

  /* =======================================================
     MODULE 7: NOTE / CARD EDITOR (IOS/ANDROID SAFE)
     ======================================================= */
  const NoteEditor = {
    editingNoteId: null,
    onSavedCallback: null,
    lastFocusedEditor: null,
    savedRange: null,

    getActiveEditor() {
      if (this.lastFocusedEditor && document.body.contains(this.lastFocusedEditor)) {
        return this.lastFocusedEditor;
      }
      return document.getElementById('noteFront');
    },

    captureSelection() {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      const frontEl = document.getElementById('noteFront');
      const backEl = document.getElementById('noteBack');
      if (frontEl.contains(range.commonAncestorContainer)) {
        this.lastFocusedEditor = frontEl;
        this.savedRange = range.cloneRange();
      } else if (backEl.contains(range.commonAncestorContainer)) {
        this.lastFocusedEditor = backEl;
        this.savedRange = range.cloneRange();
      }
    },

    restoreSelection(targetEditor) {
      const editor = targetEditor || this.getActiveEditor();
      editor.focus();
      if (this.savedRange && editor.contains(this.savedRange.commonAncestorContainer)) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(this.savedRange);
      }
    },

    insertNodeAtSelection(editor, node) {
      editor.focus();
      const sel = window.getSelection();
      if (this.savedRange && editor.contains(this.savedRange.commonAncestorContainer)) {
        const range = this.savedRange.cloneRange();
        range.deleteContents();
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        this.savedRange = range.cloneRange();
      } else {
        editor.appendChild(node);
        const range = document.createRange();
        range.setStartAfter(node);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        this.savedRange = range.cloneRange();
      }
    },

    openCreate(defaultDeckId = '', onSaved = null) {
      if (!Store.decks.length) {
        UI.toast('Create a deck first', 'error');
        return;
      }
      this.editingNoteId = null;
      this.onSavedCallback = onSaved;
      this.savedRange = null;
      document.getElementById('modalNoteTitle').textContent = 'Add';
      document.getElementById('btnSaveNote').textContent = 'Add';

      const candidateId = defaultDeckId || DecksView.overviewDeckId || DecksView.selectedDeckId;
      const validDeckId = Store.getDeckById(candidateId) ? candidateId : Store.decks[0].id;
      UI.fillDeckSelect(document.getElementById('noteDeckSelect'), false, validDeckId);

      document.getElementById('noteTypeSelect').value = 'basic';
      const frontEl = document.getElementById('noteFront');
      frontEl.innerHTML = '';
      document.getElementById('noteBack').innerHTML = '';
      document.getElementById('noteTags').value = '';
      document.getElementById('btnSaveNoteAddAnother').classList.remove('hidden');
      this.lastFocusedEditor = frontEl;
      this.updateLabels();
      UI.openModal('modalNote');
      setTimeout(() => frontEl.focus(), 40);
    },

    openEdit(noteId, onSaved = null) {
      const note = Store.getNoteById(noteId);
      if (!note) return;
      this.editingNoteId = noteId;
      this.onSavedCallback = onSaved;
      this.savedRange = null;
      document.getElementById('modalNoteTitle').textContent = 'Edit Current';
      document.getElementById('btnSaveNote').textContent = 'Save';
      UI.fillDeckSelect(document.getElementById('noteDeckSelect'), false, note.deckId);
      document.getElementById('noteTypeSelect').value = note.type;
      const frontEl = document.getElementById('noteFront');
      frontEl.innerHTML = note.front;
      document.getElementById('noteBack').innerHTML = note.back;
      document.getElementById('noteTags').value = (note.tags || []).join(' ');
      document.getElementById('btnSaveNoteAddAnother').classList.add('hidden');
      this.lastFocusedEditor = frontEl;
      this.updateLabels();
      UI.openModal('modalNote');
    },

    updateLabels() {
      const type = document.getElementById('noteTypeSelect').value;
      const frontLabel = document.getElementById('noteFrontLabel');
      const backLabel = document.getElementById('noteBackLabel');
      if (type === 'cloze') {
        frontLabel.textContent = 'Text (use {{c1::...}} for cloze deletions)';
        backLabel.textContent = 'Back Extra';
      } else {
        frontLabel.textContent = 'Front';
        backLabel.textContent = 'Back';
      }
    },

    insertCloze() {
      const frontEl = document.getElementById('noteFront');
      this.restoreSelection(frontEl);
      const sel = window.getSelection();
      const inFront = sel && sel.rangeCount > 0 && frontEl.contains(sel.getRangeAt(0).commonAncestorContainer);
      const text = inFront ? sel.toString() : '';
      const nums = Utils.getClozeNumbers(frontEl.innerHTML);
      const nextNum = nums.length ? Math.max(...nums) + 1 : 1;
      const snippet = `{{c${nextNum}::${text || '...'}}}`;

      if (!inFront) {
        const range = document.createRange();
        range.selectNodeContents(frontEl);
        range.collapse(false);
        this.savedRange = range;
      } else {
        this.savedRange = sel.getRangeAt(0).cloneRange();
      }
      this.insertNodeAtSelection(frontEl, document.createTextNode(snippet));
    },

    insertImage(file) {
      if (!file) return;
      const targetEditor = this.getActiveEditor();
      const reader = new FileReader();
      reader.onload = e => {
        const img = new Image();
        img.onload = () => {
          const maxW = 900;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.82);

          const imgEl = document.createElement('img');
          imgEl.src = dataUrl;
          imgEl.alt = 'card image';
          this.insertNodeAtSelection(targetEditor, imgEl);
        };
        img.onerror = () => UI.toast('Failed to load image', 'error');
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    },

    async save(keepOpen = false) {
      const deckId = document.getElementById('noteDeckSelect').value;
      const type = document.getElementById('noteTypeSelect').value;
      const front = document.getElementById('noteFront').innerHTML.trim();
      const back = document.getElementById('noteBack').innerHTML.trim();
      const tags = Utils.parseTags(document.getElementById('noteTags').value);

      if (!Utils.stripHtml(front) && !front.includes('<img')) {
        return UI.toast('Front field cannot be empty', 'error');
      }
      if (type !== 'cloze' && !Utils.stripHtml(back) && !back.includes('<img')) {
        return UI.toast('Back field cannot be empty', 'error');
      }
      if (type === 'cloze' && !Utils.getClozeNumbers(front).length) {
        return UI.toast('No cloze deletions found (use {{c1::text}})', 'error');
      }

      if (this.editingNoteId) {
        await Store.updateNote(this.editingNoteId, { deckId, type, front, back, tags });
        UI.toast('Card updated');
      } else {
        await Store.createNote({ deckId, type, front, back, tags });
        UI.toast('Added');
      }

      if (this.onSavedCallback) this.onSavedCallback();
      if (UI.currentView === 'decks') DecksView.render();
      if (UI.currentView === 'overview' && DecksView.overviewDeckId) {
        DecksView.openOverview(DecksView.overviewDeckId, { pushHistory: false });
      }
      if (UI.currentView === 'browser') BrowserView.render();

      if (keepOpen) {
        const frontEl = document.getElementById('noteFront');
        frontEl.innerHTML = '';
        document.getElementById('noteBack').innerHTML = '';
        this.lastFocusedEditor = frontEl;
        this.savedRange = null;
        frontEl.focus();
      } else {
        UI.closeModal('modalNote');
      }
    }
  };

  /* =======================================================
     MODULE 8: STUDY / REVIEWER VIEW
     ======================================================= */
  const StudyView = {
    deckId: null,
    currentCard: null,
    showingAnswer: false,
    cardShownAt: 0,
    undoStack: [],

    purgeUndoForCards(cardIdSet) {
      if (!cardIdSet || !cardIdSet.size) return;
      this.undoStack = this.undoStack.filter(entry => !cardIdSet.has(entry.prevCard.id));
      this.updateUndoButtons();
    },

    start(deckId, opts = {}) {
      this.deckId = deckId;
      this.undoStack = [];
      const deck = Store.getDeckById(deckId);
      if (!deck) return;
      UI.showView('study', opts);
      this.nextCard();
    },

    getNextCardAndCounts() {
      const deck = Store.getDeckById(this.deckId);
      const s = { ...SM2.defaultSettings(), ...(deck ? deck.settings : {}) };
      const ids = Store.getDescendantDeckIds(this.deckId);
      const idSet = new Set(ids);
      const now = Date.now();
      const today = Store.getTodayStatsForDecks(ids);

      const newList = [];
      const learnDueList = [];
      const learnAheadList = [];
      const revList = [];

      for (const c of Store.cards) {
        if (!idSet.has(c.deckId) || !Store.isCardAvailable(c, now)) continue;
        if (c.state === 'new') {
          newList.push(c);
        } else if (c.state === 'learning' || c.state === 'relearning') {
          if (c.due <= now) learnDueList.push(c);
          else if (c.due <= now + LEARN_AHEAD_MS) learnAheadList.push(c);
        } else if (c.state === 'review' && c.due <= now) {
          revList.push(c);
        }
      }

      learnDueList.sort((a, b) => a.due - b.due);
      learnAheadList.sort((a, b) => a.due - b.due);
      revList.sort((a, b) => a.due - b.due);
      newList.sort((a, b) => a.createdAt - b.createdAt);

      const newLeft = Math.max(0, s.newPerDay - today.newSeen);
      const revLeft = Math.max(0, s.maxReviews - today.reviewsSeen);

      const counts = {
        newCount: Math.min(newList.length, newLeft),
        learnCount: learnDueList.length + learnAheadList.length,
        reviewCount: Math.min(revList.length, revLeft)
      };

      let pick = null;
      if (learnDueList.length) pick = learnDueList[0];
      else if (counts.reviewCount > 0) pick = revList[0];
      else if (counts.newCount > 0) pick = newList[0];
      else if (learnAheadList.length) pick = learnAheadList[0];

      return { card: pick, counts };
    },

    renderCounters(counts, activeCard) {
      const cNew = document.getElementById('cntNew');
      const cLearn = document.getElementById('cntLearn');
      const cDue = document.getElementById('cntDue');

      cNew.textContent = counts.newCount;
      cLearn.textContent = counts.learnCount;
      cDue.textContent = counts.reviewCount;

      cNew.classList.toggle('active-queue', Boolean(activeCard && activeCard.state === 'new'));
      cLearn.classList.toggle(
        'active-queue',
        Boolean(activeCard && (activeCard.state === 'learning' || activeCard.state === 'relearning'))
      );
      cDue.classList.toggle('active-queue', Boolean(activeCard && activeCard.state === 'review'));
    },

    renderFlag(card) {
      const el = document.getElementById('studyFlagIndicator');
      const f = (card && card.flag) || 0;
      el.className = 'study-flag-indicator';
      if (f > 0) el.classList.add(`flag-color-${f}`);
      else el.classList.add('hidden');
    },

    renderCardSides(card) {
      const note = Store.getNoteById(card.noteId);
      if (!note) return { front: '', back: '' };

      let front = note.front;
      let back = note.back;

      if (note.type === 'reverse' && card.ord === 1) {
        front = note.back;
        back = note.front;
      } else if (note.type === 'cloze') {
        front = Utils.renderCloze(note.front, card.ord, false);
        back =
          Utils.renderCloze(note.front, card.ord, true) +
          (note.back ? `<div class="muted" style="margin-top:14px">${note.back}</div>` : '');
      }

      return { front, back };
    },

    updateUndoButtons() {
      const disabled = this.undoStack.length === 0;
      document.getElementById('moreUndo').disabled = disabled;
      document.getElementById('menuUndo').disabled = disabled;
      document.getElementById('btnDoneUndo').classList.toggle('hidden', disabled);
    },

    displayCard(card, counts) {
      this.currentCard = card;
      this.showingAnswer = false;
      this.cardShownAt = Date.now();
      this.renderCounters(counts, card);
      this.renderFlag(card);
      this.updateUndoButtons();

      document.getElementById('studyStage').classList.remove('hidden');
      document.getElementById('studyControls').classList.remove('hidden');
      document.getElementById('studyDone').classList.add('hidden');

      const view = this.renderCardSides(card);
      document.getElementById('studyFront').innerHTML = view.front;
      document.getElementById('studyBack').innerHTML = view.back;
      document.getElementById('studyDivider').classList.add('hidden');
      document.getElementById('studyBack').classList.add('hidden');

      document.getElementById('showAnswerWrap').classList.remove('hidden');
      document.getElementById('ratingGrid').classList.add('hidden');

      const deck = Store.getDeckById(card.deckId);
      const settings = deck ? deck.settings : SM2.defaultSettings();
      for (let r = 1; r <= 4; r++) {
        document.getElementById(`int-${r}`).textContent = SM2.schedule(card, settings, r).label;
      }
      document.getElementById('studyStage').scrollTop = 0;
    },

    refreshCurrent() {
      if (!this.currentCard) return this.nextCard();
      const fresh = Store.cards.find(c => c.id === this.currentCard.id);
      if (!fresh || !Store.isCardAvailable(fresh)) return this.nextCard();
      const { counts } = this.getNextCardAndCounts();
      const wasShowing = this.showingAnswer;
      this.displayCard(fresh, counts);
      if (wasShowing) this.showAnswer();
    },

    nextCard() {
      const { card, counts } = this.getNextCardAndCounts();
      if (!card) {
        this.currentCard = null;
        this.renderCounters(counts, null);
        this.updateUndoButtons();
        document.getElementById('studyStage').classList.add('hidden');
        document.getElementById('studyControls').classList.add('hidden');
        document.getElementById('studyDone').classList.remove('hidden');
        return;
      }
      this.displayCard(card, counts);
    },

    showAnswer() {
      if (!this.currentCard || this.showingAnswer) return;
      this.showingAnswer = true;
      document.getElementById('studyDivider').classList.remove('hidden');
      document.getElementById('studyBack').classList.remove('hidden');
      document.getElementById('showAnswerWrap').classList.add('hidden');
      document.getElementById('ratingGrid').classList.remove('hidden');
    },

    async answer(rating) {
      if (!this.currentCard || !this.showingAnswer) return;
      const card = this.currentCard;
      const prevCard = { ...card };
      const deck = Store.getDeckById(card.deckId);
      const settings = deck ? deck.settings : SM2.defaultSettings();
      const { card: updated } = SM2.schedule(card, settings, rating);
      const durationMs = Math.min(60000, Math.max(500, Date.now() - this.cardShownAt));

      const review = {
        id: Utils.uid('rev'),
        cardId: card.id,
        deckId: card.deckId,
        rating,
        timestamp: Date.now(),
        durationMs,
        prevState: prevCard.state,
        kind: prevCard.state === 'new' ? 'new' : prevCard.state === 'review' ? 'review' : 'learn',
        prevInterval: prevCard.interval || 0,
        newInterval: updated.interval || 0
      };

      await DB.put('cards', updated);
      await DB.put('reviews', review);

      const idx = Store.cards.findIndex(c => c.id === card.id);
      if (idx !== -1) Store.cards[idx] = updated;
      Store.reviews.push(review);
      Store.markDirty();

      this.undoStack.push({ type: 'review', prevCard, reviewId: review.id });
      this.nextCard();
    },

    async setFlag(flagNum) {
      if (!this.currentCard) return;
      const newFlag = this.currentCard.flag === flagNum ? 0 : flagNum;
      this.currentCard.flag = newFlag;
      await DB.put('cards', this.currentCard);
      Store.markDirty();
      this.renderFlag(this.currentCard);
      UI.closeAllPopovers();
    },

    async buryCurrent() {
      if (!this.currentCard) return;
      const prevCard = { ...this.currentCard };
      this.currentCard.buriedUntil = Utils.startOfToday() + DAY_MS;
      await DB.put('cards', this.currentCard);
      Store.markDirty();
      this.undoStack.push({ type: 'card', prevCard });
      UI.closeAllPopovers();
      UI.toast('Card buried');
      this.nextCard();
    },

    async suspendCurrent() {
      if (!this.currentCard) return;
      const prevCard = { ...this.currentCard };
      this.currentCard.suspended = true;
      await DB.put('cards', this.currentCard);
      Store.markDirty();
      this.undoStack.push({ type: 'card', prevCard });
      UI.closeAllPopovers();
      UI.toast('Card suspended');
      this.nextCard();
    },

    showCardInfo() {
      if (!this.currentCard) return;
      const c = this.currentCard;
      const deck = Store.getDeckById(c.deckId);
      const note = Store.getNoteById(c.noteId);
      const html = `
        <table class="info-table">
          <tbody>
            <tr><td>Deck</td><td>${Utils.escapeHtml(deck ? deck.name : '—')}</td></tr>
            <tr><td>Added</td><td>${new Date(c.createdAt || Date.now()).toLocaleString()}</td></tr>
            <tr><td>State</td><td>${Utils.escapeHtml(c.state)}</td></tr>
            <tr><td>Due</td><td>${Utils.escapeHtml(Utils.formatDue(c))}</td></tr>
            <tr><td>Interval</td><td>${c.interval ? `${c.interval} days` : '—'}</td></tr>
            <tr><td>Ease</td><td>${Math.round((c.ease || 2.5) * 100)}%</td></tr>
            <tr><td>Reviews</td><td>${c.reps || 0}</td></tr>
            <tr><td>Lapses</td><td>${c.lapses || 0}</td></tr>
            <tr><td>Tags</td><td>${Utils.escapeHtml((note && note.tags ? note.tags : []).join(' ') || '—')}</td></tr>
          </tbody>
        </table>
      `;
      document.getElementById('cardInfoBody').innerHTML = html;
      UI.openModal('modalCardInfo');
    },

    async deleteCurrentNote() {
      if (!this.currentCard) return;
      UI.closeAllPopovers();
      if (!confirm('Delete this note and all of its cards?')) return;
      await Store.deleteNote(this.currentCard.noteId);
      UI.toast('Note deleted');
      this.nextCard();
    },

    async undo() {
      if (!this.undoStack.length) return;
      const entry = this.undoStack.pop();
      if (!Store.getNoteById(entry.prevCard.noteId)) {
        this.updateUndoButtons();
        return;
      }

      await DB.put('cards', entry.prevCard);
      const idx = Store.cards.findIndex(c => c.id === entry.prevCard.id);
      if (idx !== -1) Store.cards[idx] = entry.prevCard;

      if (entry.type === 'review' && entry.reviewId) {
        await DB.remove('reviews', entry.reviewId);
        Store.reviews = Store.reviews.filter(r => r.id !== entry.reviewId);
      }

      UI.closeAllPopovers();
      UI.toast('Undo complete');
      if (UI.currentView === 'study') {
        const { counts } = this.getNextCardAndCounts();
        this.displayCard(entry.prevCard, counts);
      } else if (UI.currentView === 'decks') {
        DecksView.render();
      } else if (UI.currentView === 'overview' && DecksView.overviewDeckId) {
        DecksView.openOverview(DecksView.overviewDeckId, { pushHistory: false });
      }
      this.updateUndoButtons();
    }
  };

  /* =======================================================
     MODULE 9: CARD BROWSER
     ======================================================= */
  const BrowserView = {
    sortField: 'due',
    sortDir: 1,
    selectedIds: new Set(),
    activeSidebarFilter: '',

    renderSidebar() {
      const deckTree = document.getElementById('browserDeckTree');
      const sortedDecks = [...Store.decks].sort((a, b) => a.name.localeCompare(b.name, 'en'));
      deckTree.innerHTML = sortedDecks
        .map(d => {
          const safeName = d.name.replace(/"/g, '');
          const f = `deck:"${safeName}"`;
          const active = this.activeSidebarFilter === f ? 'active' : '';
          return `<button type="button" class="sidebar-item ${active}" data-bfilter="${Utils.escapeHtml(f)}">${Utils.escapeHtml(d.name)}</button>`;
        })
        .join('');

      const tagSet = new Set();
      Store.notes.forEach(n => (n.tags || []).forEach(t => tagSet.add(t)));
      const tags = [...tagSet].sort((a, b) => a.localeCompare(b));
      const tagList = document.getElementById('browserTagList');
      tagList.innerHTML = tags.length
        ? tags
            .map(t => {
              const f = `tag:${t}`;
              const active = this.activeSidebarFilter === f ? 'active' : '';
              return `<button type="button" class="sidebar-item ${active}" data-bfilter="${Utils.escapeHtml(f)}">#${Utils.escapeHtml(t)}</button>`;
            })
            .join('')
        : '<div class="muted" style="padding:4px 8px;font-size:12px">No tags</div>';

      document.querySelectorAll('.browser-sidebar .sidebar-item[data-bfilter]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.bfilter === this.activeSidebarFilter);
      });
    },

    matchesQuery(row, rawQuery) {
      if (!rawQuery) return true;
      const tokens = rawQuery.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
      const now = Date.now();
      for (const tok of tokens) {
        const lower = tok.toLowerCase();
        if (lower.startsWith('deck:')) {
          const val = lower.slice(5).replace(/^"|"$/g, '');
          const dn = row.deck.name.toLowerCase();
          if (dn !== val && !dn.startsWith(val + '::')) return false;
        } else if (lower.startsWith('tag:')) {
          const val = lower.slice(4).replace(/^"|"$/g, '');
          if (!(row.note.tags || []).some(t => t.toLowerCase() === val)) return false;
        } else if (lower.startsWith('flag:')) {
          const val = parseInt(lower.slice(5), 10);
          if ((row.card.flag || 0) !== val) return false;
        } else if (lower === 'is:new') {
          if (row.card.state !== 'new') return false;
        } else if (lower === 'is:learn') {
          if (row.card.state !== 'learning' && row.card.state !== 'relearning') return false;
        } else if (lower === 'is:review') {
          if (row.card.state !== 'review') return false;
        } else if (lower === 'is:due') {
          if (!Store.isCardAvailable(row.card, now) || row.card.state === 'new') return false;
          const isLearnDue = (row.card.state === 'learning' || row.card.state === 'relearning') && row.card.due <= now + LEARN_AHEAD_MS;
          const isRevDue = row.card.state === 'review' && row.card.due <= now;
          if (!isLearnDue && !isRevDue) return false;
        } else if (lower === 'is:suspended') {
          if (!row.card.suspended) return false;
        } else if (lower === 'is:buried') {
          if (!(row.card.buriedUntil && row.card.buriedUntil > now)) return false;
        } else {
          const plain = lower.replace(/^"|"$/g, '');
          const hay = `${row.frontText} ${row.backText} ${row.deck.name} ${(row.note.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(plain)) return false;
        }
      }
      return true;
    },

    render() {
      this.renderSidebar();
      UI.fillDeckSelect(document.getElementById('bulkTargetDeck'), false);

      const query = document.getElementById('browserSearch').value.trim();

      const existingCardIds = new Set(Store.cards.map(c => c.id));
      for (const id of [...this.selectedIds]) {
        if (!existingCardIds.has(id)) this.selectedIds.delete(id);
      }

      let rows = Store.cards
        .map(c => {
          const note = Store.getNoteById(c.noteId);
          const deck = Store.getDeckById(c.deckId);
          if (!note || !deck) return null;
          const frontText = Utils.stripHtml(note.type === 'reverse' && c.ord === 1 ? note.back : note.front);
          const backText = Utils.stripHtml(note.type === 'reverse' && c.ord === 1 ? note.front : note.back);
          return { card: c, note, deck, frontText, backText };
        })
        .filter(Boolean)
        .filter(r => this.matchesQuery(r, query));

      rows.sort((a, b) => {
        switch (this.sortField) {
          case 'front': return a.frontText.localeCompare(b.frontText, 'en') * this.sortDir;
          case 'deck': return a.deck.name.localeCompare(b.deck.name, 'en') * this.sortDir;
          case 'state': return a.card.state.localeCompare(b.card.state) * this.sortDir;
          case 'interval': return ((a.card.interval || 0) - (b.card.interval || 0)) * this.sortDir;
          case 'ease': return ((a.card.ease || 2.5) - (b.card.ease || 2.5)) * this.sortDir;
          default: return ((a.card.due || 0) - (b.card.due || 0)) * this.sortDir;
        }
      });

      document.getElementById('browserSummary').textContent = `${rows.length} of ${Store.cards.length} cards shown`;

      const stateLabels = { new: 'New', learning: 'Learning', review: 'Review', relearning: 'Relearning' };
      const now = Date.now();
      const tbody = document.getElementById('browserBody');
      tbody.innerHTML = rows
        .map(r => {
          const checked = this.selectedIds.has(r.card.id) ? 'checked' : '';
          const rowClass = r.card.suspended
            ? 'row-suspended'
            : r.card.buriedUntil && r.card.buriedUntil > now
            ? 'row-buried'
            : '';
          const flagHtml = r.card.flag ? `<span class="flag-color-${r.card.flag}" style="margin-right:5px">⚑</span>` : '';
          return `
            <tr class="${rowClass}">
              <td class="col-check"><input type="checkbox" class="row-check" data-id="${r.card.id}" ${checked} /></td>
              <td class="front-cell" title="${Utils.escapeHtml(r.frontText)}">${flagHtml}${Utils.escapeHtml(r.frontText || '—')}</td>
              <td>${Utils.escapeHtml(r.deck.name)}</td>
              <td>${stateLabels[r.card.state] || r.card.state}</td>
              <td>${Utils.escapeHtml(Utils.formatDue(r.card))}</td>
              <td>${r.card.interval ? `${r.card.interval}d` : '—'}</td>
              <td>${Math.round((r.card.ease || 2.5) * 100)}%</td>
              <td>${Utils.escapeHtml((r.note.tags || []).join(' '))}</td>
              <td class="col-actions">
                <button type="button" class="row-action-btn" data-bedit="${r.note.id}" title="Edit">Edit</button>
                <button type="button" class="row-action-btn" data-bdel="${r.card.id}" title="Delete">✕</button>
              </td>
            </tr>
          `;
        })
        .join('');

      const selectAll = document.getElementById('browserSelectAll');
      selectAll.checked = rows.length > 0 && rows.every(r => this.selectedIds.has(r.card.id));
      this.updateBulkBar();
    },

    updateBulkBar() {
      const bar = document.getElementById('bulkBar');
      const count = this.selectedIds.size;
      bar.classList.toggle('hidden', count === 0);
      document.getElementById('bulkCount').textContent = `${count} selected`;
    },

    async bulkMove() {
      const targetDeckId = document.getElementById('bulkTargetDeck').value;
      if (!targetDeckId || !this.selectedIds.size) return;

      const noteIds = new Set(Store.cards.filter(c => this.selectedIds.has(c.id)).map(c => c.noteId));
      const updatedCards = [];
      for (const c of Store.cards) {
        if (noteIds.has(c.noteId)) {
          c.deckId = targetDeckId;
          updatedCards.push(c);
        }
      }
      const updatedNotes = [];
      for (const n of Store.notes) {
        if (noteIds.has(n.id)) {
          n.deckId = targetDeckId;
          updatedNotes.push(n);
        }
      }
      await DB.putMany('cards', updatedCards);
      await DB.putMany('notes', updatedNotes);
      Store.markDirty();
      this.selectedIds.clear();
      UI.toast(`Moved ${updatedCards.length} card(s)`);
      this.render();
    },

    async bulkAddTag() {
      const tagStr = document.getElementById('bulkTagInput').value.trim();
      const newTags = Utils.parseTags(tagStr);
      if (!newTags.length || !this.selectedIds.size) return;
      const noteIds = new Set(Store.cards.filter(c => this.selectedIds.has(c.id)).map(c => c.noteId));
      const updated = [];
      for (const n of Store.notes) {
        if (noteIds.has(n.id)) {
          n.tags = [...new Set([...(n.tags || []), ...newTags])];
          updated.push(n);
        }
      }
      await DB.putMany('notes', updated);
      Store.markDirty();
      document.getElementById('bulkTagInput').value = '';
      UI.toast('Tags added');
      this.render();
    },

    async bulkToggleSuspend() {
      if (!this.selectedIds.size) return;
      const targets = Store.cards.filter(c => this.selectedIds.has(c.id));
      const anyActive = targets.some(c => !c.suspended);
      targets.forEach(c => { c.suspended = anyActive; });
      await DB.putMany('cards', targets);
      Store.markDirty();
      UI.toast(anyActive ? 'Cards suspended' : 'Cards unsuspended');
      this.render();
    },

    async bulkUnbury() {
      if (!this.selectedIds.size) return;
      const targets = Store.cards.filter(c => this.selectedIds.has(c.id));
      targets.forEach(c => { c.buriedUntil = 0; });
      await DB.putMany('cards', targets);
      Store.markDirty();
      UI.toast('Cards unburied');
      this.render();
    },

    async bulkDelete() {
      if (!this.selectedIds.size) return;
      if (!confirm(`Delete ${this.selectedIds.size} selected card(s)?`)) return;
      await Store.deleteCards([...this.selectedIds]);
      this.selectedIds.clear();
      UI.toast('Deleted');
      this.render();
    }
  };

  /* =======================================================
     MODULE 10: STATISTICS (RETINA / HIDPI CANVAS)
     ======================================================= */
  const StatsView = {
    lastByDay: null,

    render() {
      const todayKey = Utils.dateKey();
      const byDay = new Map();
      for (const r of Store.reviews) {
        const k = Utils.dateKey(r.timestamp);
        byDay.set(k, (byDay.get(k) || 0) + 1);
      }
      this.lastByDay = byDay;

      document.getElementById('statToday').textContent = byDay.get(todayKey) || 0;

      let streak = 0;
      let cursor = Utils.startOfToday();
      if (!byDay.has(Utils.dateKey(cursor))) cursor -= DAY_MS;
      while (byDay.has(Utils.dateKey(cursor))) {
        streak++;
        cursor -= DAY_MS;
      }
      document.getElementById('statStreak').textContent = `${streak} ${streak === 1 ? 'day' : 'days'}`;

      const total = Store.cards.length;
      let newC = 0, learnC = 0, youngC = 0, matureC = 0;
      for (const c of Store.cards) {
        if (c.state === 'new') newC++;
        else if (c.state === 'learning' || c.state === 'relearning') learnC++;
        else if ((c.interval || 0) >= 21) matureC++;
        else youngC++;
      }
      document.getElementById('statTotalCards').textContent = total;
      document.getElementById('statMaturePct').textContent = total ? `${Math.round((matureC / total) * 100)}%` : '0%';

      const pct = n => (total ? (n / total) * 100 : 0);
      document.getElementById('distBar').innerHTML = `
        <div class="dist-seg new" style="width:${pct(newC)}%"></div>
        <div class="dist-seg learn" style="width:${pct(learnC)}%"></div>
        <div class="dist-seg young" style="width:${pct(youngC)}%"></div>
        <div class="dist-seg mature" style="width:${pct(matureC)}%"></div>
      `;
      document.getElementById('distLegend').innerHTML = `
        <span><span class="dist-dot" style="background:var(--anki-new)"></span>New: <b>${newC}</b></span>
        <span><span class="dist-dot" style="background:var(--anki-learn)"></span>Learning: <b>${learnC}</b></span>
        <span><span class="dist-dot" style="background:#66bb6a"></span>Young: <b>${youngC}</b></span>
        <span><span class="dist-dot" style="background:var(--anki-due)"></span>Mature: <b>${matureC}</b></span>
      `;

      this.draw30DaysChart(byDay);
      this.drawHeatmap(byDay);
    },

    draw30DaysChart(byDay) {
      const wrap = document.getElementById('chartWrap');
      const canvas = document.getElementById('chart30Days');
      if (!wrap || !canvas) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const cssW = Math.max(280, Math.floor(wrap.clientWidth || 760));
      const cssH = 220;
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const styles = getComputedStyle(document.documentElement);
      const barColor = styles.getPropertyValue('--anki-due').trim();
      const muted = styles.getPropertyValue('--text-muted').trim();
      const border = styles.getPropertyValue('--border').trim();

      const days = [];
      const today = Utils.startOfToday();
      for (let i = 29; i >= 0; i--) {
        const ts = today - i * DAY_MS;
        days.push({ ts, count: byDay.get(Utils.dateKey(ts)) || 0 });
      }
      const maxVal = Math.max(5, ...days.map(d => d.count));

      const padL = 34, padR = 10, padT = 14, padB = 24;
      const plotW = cssW - padL - padR;
      const plotH = cssH - padT - padB;

      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.fillStyle = muted;
      ctx.font = '11px -apple-system, BlinkMacSystemFont, sans-serif';
      for (let i = 0; i <= 4; i++) {
        const y = Math.round(padT + (plotH * i) / 4) + 0.5;
        const val = Math.round(maxVal * (1 - i / 4));
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(cssW - padR, y);
        ctx.stroke();
        ctx.fillText(String(val), 4, y + 4);
      }

      const barStep = plotW / days.length;
      const barW = Math.max(4, barStep * 0.65);
      const labelStep = cssW < 420 ? 7 : 5;
      days.forEach((d, idx) => {
        const h = (d.count / maxVal) * plotH;
        const x = padL + idx * barStep + (barStep - barW) / 2;
        const y = padT + plotH - h;
        ctx.fillStyle = d.count > 0 ? barColor : border;
        ctx.fillRect(x, y, barW, Math.max(d.count > 0 ? 2 : 1, h));

        if (idx % labelStep === 0 || idx === 29) {
          const dt = new Date(d.ts);
          ctx.fillStyle = muted;
          ctx.fillText(`${dt.getMonth() + 1}/${dt.getDate()}`, Math.max(padL, x - 6), cssH - 6);
        }
      });
    },

    drawHeatmap(byDay) {
      const grid = document.getElementById('heatmapGrid');
      const today = Utils.startOfToday();
      const cells = [];
      for (let i = 179; i >= 0; i--) {
        const ts = today - i * DAY_MS;
        const k = Utils.dateKey(ts);
        const count = byDay.get(k) || 0;
        let lvl = 0;
        if (count >= 1 && count <= 4) lvl = 1;
        else if (count >= 5 && count <= 14) lvl = 2;
        else if (count >= 15 && count <= 29) lvl = 3;
        else if (count >= 30) lvl = 4;
        cells.push(`<div class="hm-cell lvl-${lvl}" title="${k}: ${count} ${count === 1 ? 'review' : 'reviews'}"></div>`);
      }
      grid.innerHTML = cells.join('');
    }
  };

  /* =======================================================
     MODULE 11: FILE IMPORT / EXPORT, DECK PACKAGES & BACKUP
     ======================================================= */
  const IO = {
    pendingImport: null, // { items: [{ deckName, type, front, back, tags, deckSettings? }], summary }

    openModal(tab = 'import') {
      this.fillDeckSelects();
      this.switchTab(tab);
      if (tab === 'backup') PWA.refreshOfflineStatus();
      UI.openModal('modalIO');
    },

    switchTab(tab) {
      document.querySelectorAll('.io-tab').forEach(b => b.classList.toggle('active', b.dataset.iotab === tab));
      document.querySelectorAll('.io-pane').forEach(p => p.classList.toggle('active', p.id === `io-pane-${tab}`));
      if (tab === 'backup') PWA.refreshOfflineStatus();
    },

    fillDeckSelects() {
      UI.fillDeckSelect(
        document.getElementById('fileImportDeck'),
        false,
        '__from_filename__',
        { value: '__from_filename__', label: '+ Create deck from filename' }
      );
      UI.fillDeckSelect(document.getElementById('txtImportDeck'), false);
      UI.fillDeckSelect(document.getElementById('exportDeckSelect'), true, '');
    },

    resolveNoteType(rawType, front, defaultType) {
      const t = String(rawType || '').trim().toLowerCase();
      if (t === 'cloze' || t.includes('cloze')) return 'cloze';
      if (t === 'reverse' || t.includes('revers')) return 'reverse';
      if (t === 'basic') return 'basic';
      if (defaultType === 'auto') {
        return Utils.getClozeNumbers(front).length ? 'cloze' : 'basic';
      }
      return defaultType || 'basic';
    },

    /** Parses Anki Plain Text (.txt), CSV, TSV, or JSON Deck Package */
    parseSingleFile(filename, rawText, defaultDeckName, defaultType) {
      const lowerName = filename.toLowerCase();
      if (lowerName.endsWith('.apkg')) {
        throw new Error('APKG_UNSUPPORTED');
      }

      const text = rawText.replace(/^\uFEFF/, '');
      const items = [];

      if (lowerName.endsWith('.json')) {
        const data = JSON.parse(text);
        const deckSettingsMap = new Map();

        // Deck Package or Full Backup JSON
        if (data && !Array.isArray(data) && Array.isArray(data.decks) && Array.isArray(data.notes)) {
          const deckNameById = new Map();
          data.decks.forEach(d => {
            deckNameById.set(d.id, d.name);
            if (d.settings) deckSettingsMap.set(d.name, d.settings);
          });
          for (const n of data.notes) {
            if (!n.front) continue;
            const dName = n.deck || deckNameById.get(n.deckId) || defaultDeckName;
            items.push({
              deckName: dName,
              deckSettings: deckSettingsMap.get(dName) || null,
              type: this.resolveNoteType(n.type, n.front, defaultType),
              front: String(n.front),
              back: String(n.back || ''),
              tags: Array.isArray(n.tags) ? n.tags : Utils.parseTags(n.tags || '')
            });
          }
          return items;
        }

        // Plain JSON array or { notes: [...] }
        const list = Array.isArray(data) ? data : data.notes || [];
        for (const n of list) {
          if (!n || !n.front) continue;
          items.push({
            deckName: n.deck ? String(n.deck) : defaultDeckName,
            type: this.resolveNoteType(n.type, n.front, defaultType),
            front: String(n.front),
            back: String(n.back || ''),
            tags: Array.isArray(n.tags) ? n.tags : Utils.parseTags(n.tags || '')
          });
        }
        return items;
      }

      // Text / Anki Plain Text / CSV / TSV
      const lines = text.split(/\r?\n/);
      let sep = null;
      let isHtml = true;
      let deckCol = -1;
      let typeCol = -1;
      let tagsCol = -1;
      let headerDeck = null;
      let headerType = null;
      let bodyStart = 0;

      // Parse Anki Desktop #directives at top of file
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i].trim();
        if (!l) {
          bodyStart = i + 1;
          continue;
        }
        if (l.startsWith('#')) {
          bodyStart = i + 1;
          const m = l.match(/^#([^:]+):(.*)$/);
          if (m) {
            const key = m[1].trim().toLowerCase();
            const val = m[2].trim();
            if (key === 'separator') {
              const v = val.toLowerCase();
              if (v === 'tab') sep = '\t';
              else if (v === 'comma') sep = ',';
              else if (v === 'semicolon') sep = ';';
              else if (v === 'pipe') sep = '|';
              else if (v === 'colon') sep = ':';
              else if (v === 'space') sep = ' ';
              else if (val.length === 1) sep = val;
            } else if (key === 'html') {
              isHtml = val.toLowerCase() !== 'false';
            } else if (key === 'deck column') {
              deckCol = parseInt(val, 10) - 1;
            } else if (key === 'notetype column') {
              typeCol = parseInt(val, 10) - 1;
            } else if (key === 'tags column') {
              tagsCol = parseInt(val, 10) - 1;
            } else if (key === 'deck') {
              headerDeck = val;
            } else if (key === 'notetype') {
              headerType = val;
            }
          }
        } else {
          break;
        }
      }

      const bodyText = lines.slice(bodyStart).join('\n').trim();
      if (!bodyText) return items;

      // Auto-detect delimiter if not declared
      if (!sep) {
        const sampleLine = bodyText.split(/\r?\n/)[0] || '';
        if (lowerName.endsWith('.tsv') || sampleLine.includes('\t')) sep = '\t';
        else if (/^"?deck"?\s*,\s*"?type"?/i.test(sampleLine)) sep = ',';
        else if (sampleLine.includes(';') && !sampleLine.includes(',')) sep = ';';
        else if (sampleLine.includes(';')) sep = ';';
        else sep = ',';
      }

      const rows = Utils.parseDelimited(bodyText, sep);
      if (!rows.length) return items;

      // Check for standard header row (deck,type,front,back,tags OR front,back)
      const firstRowLower = rows[0].map(c => c.trim().toLowerCase());
      let startIdx = 0;
      let isStandard5Col = false;
      if (firstRowLower[0] === 'deck' && firstRowLower[1] === 'type' && firstRowLower[2] === 'front') {
        isStandard5Col = true;
        startIdx = 1;
      } else if (['front', 'question', 'term'].includes(firstRowLower[0]) && ['back', 'answer', 'definition'].includes(firstRowLower[1])) {
        startIdx = 1;
      }

      const formatVal = v => (isHtml ? v.trim() : Utils.escapeHtml(v.trim()).replace(/\n/g, '<br>'));

      for (let i = startIdx; i < rows.length; i++) {
        const cols = rows[i];
        if (isStandard5Col || (deckCol < 0 && cols.length >= 4 && !sep.includes('\t') && ['basic', 'reverse', 'cloze'].includes((cols[1] || '').trim().toLowerCase()))) {
          const dName = (cols[0] || '').trim() || headerDeck || defaultDeckName;
          const front = formatVal(cols[2] || '');
          const back = formatVal(cols[3] || '');
          if (!front) continue;
          items.push({
            deckName: dName,
            type: this.resolveNoteType(cols[1], front, defaultType),
            front,
            back,
            tags: Utils.parseTags(cols[4] || '')
          });
        } else if (deckCol >= 0 || typeCol >= 0 || tagsCol >= 0) {
          // Anki Plain Text with explicit metadata columns
          const special = new Set([deckCol, typeCol, tagsCol].filter(idx => idx >= 0));
          const contentCols = cols.map((v, idx) => ({ v, idx })).filter(x => !special.has(x.idx)).map(x => x.v);
          const front = formatVal(contentCols[0] || '');
          const back = formatVal(contentCols[1] || '');
          if (!front) continue;
          const dName = (deckCol >= 0 && cols[deckCol] ? cols[deckCol].trim() : '') || headerDeck || defaultDeckName;
          const tRaw = (typeCol >= 0 && cols[typeCol] ? cols[typeCol].trim() : '') || headerType || '';
          const tags = tagsCol >= 0 && cols[tagsCol] ? Utils.parseTags(cols[tagsCol]) : [];
          items.push({
            deckName: dName,
            type: this.resolveNoteType(tRaw, front, defaultType),
            front,
            back,
            tags
          });
        } else if (cols.length >= 2) {
          const front = formatVal(cols[0] || '');
          const back = formatVal(cols[1] || '');
          const tags = cols.length >= 3 ? Utils.parseTags(cols[2] || '') : [];
          if (!front) continue;
          items.push({
            deckName: headerDeck || defaultDeckName,
            type: this.resolveNoteType(headerType, front, defaultType),
            front,
            back,
            tags
          });
        }
      }

      return items;
    },

    pendingFiles: null,

    async stageFilesForImport(fileList) {
      const files = [...(fileList || [])];
      if (!files.length) return;

      const loaded = [];
      let apkgDetected = false;
      for (const file of files) {
        if (file.name.toLowerCase().endsWith('.apkg')) {
          apkgDetected = true;
          continue;
        }
        try {
          loaded.push({ name: file.name, text: await file.text() });
        } catch (err) {
          console.error('File read error:', err);
          UI.toast(`Could not read "${file.name}"`, 'error');
        }
      }

      if (apkgDetected) {
        UI.toast('Direct .apkg requires SQLite; export from Anki as "Notes in Plain Text (.txt)" and import it here!', 'error');
      }

      if (!loaded.length) return;
      this.pendingFiles = loaded;
      this.reparsePendingFiles();
    },

    reparsePendingFiles() {
      if (!this.pendingFiles || !this.pendingFiles.length) return;
      const deckChoice = document.getElementById('fileImportDeck').value;
      const defaultType = document.getElementById('fileImportType').value;
      const selectedDeckObj = deckChoice !== '__from_filename__' ? Store.getDeckById(deckChoice) : null;

      const allItems = [];
      for (const file of this.pendingFiles) {
        try {
          const defaultDeckName = selectedDeckObj
            ? selectedDeckObj.name
            : Utils.deckNameFromFilename(file.name);
          const parsed = this.parseSingleFile(file.name, file.text, defaultDeckName, defaultType);
          allItems.push(...parsed);
        } catch (err) {
          console.error('Import parse error:', err);
          UI.toast(`Could not parse "${file.name}"`, 'error');
        }
      }

      if (!allItems.length) {
        this.clearImportPreview();
        UI.toast('No valid flashcards found in file', 'error');
        return;
      }

      const uniqueDecks = [...new Set(allItems.map(x => x.deckName))];
      this.pendingImport = { items: allItems, decks: uniqueDecks };
      this.renderImportPreview();
    },

    renderImportPreview() {
      const box = document.getElementById('importPreview');
      if (!this.pendingImport) {
        box.classList.add('hidden');
        return;
      }
      const { items, decks } = this.pendingImport;
      document.getElementById('importPreviewSummary').textContent =
        `Ready to import ${items.length} note(s) into ${decks.length === 1 ? `"${decks[0]}"` : `${decks.length} decks`}:`;

      const sample = items.slice(0, 4);
      document.getElementById('importPreviewList').innerHTML = sample
        .map(it => `
          <div class="preview-row">
            <div class="preview-cell">${Utils.escapeHtml(Utils.stripHtml(it.front) || '[Image]')}</div>
            <div class="preview-cell muted">${Utils.escapeHtml(Utils.stripHtml(it.back) || '—')}</div>
          </div>
        `)
        .join('') + (items.length > 4 ? `<div class="muted" style="text-align:center">...and ${items.length - 4} more</div>` : '');

      box.classList.remove('hidden');
    },

    clearImportPreview() {
      this.pendingImport = null;
      this.pendingFiles = null;
      document.getElementById('importPreview').classList.add('hidden');
    },

    async confirmFileImport() {
      if (!this.pendingImport || !this.pendingImport.items.length) return;
      const items = this.pendingImport.items;
      const deckIdCache = new Map();
      const batch = [];

      for (const it of items) {
        let deckId = deckIdCache.get(it.deckName);
        if (!deckId) {
          const deck = await Store.ensureDeck(it.deckName, it.deckSettings || null);
          if (!deck) continue;
          deckId = deck.id;
          deckIdCache.set(it.deckName, deckId);
        }
        batch.push({
          deckId,
          type: it.type,
          front: it.front,
          back: it.back,
          tags: it.tags
        });
      }

      const count = await Store.createNotesBatch(batch);
      this.clearImportPreview();
      this.fillDeckSelects();
      UI.toast(`Imported ${count} note(s)`);
      if (UI.currentView === 'decks') DecksView.render();
      if (UI.currentView === 'overview' && DecksView.overviewDeckId) DecksView.openOverview(DecksView.overviewDeckId, { pushHistory: false });
      if (UI.currentView === 'browser') BrowserView.render();
    },

    async importText() {
      const deckId = document.getElementById('txtImportDeck').value;
      const type = document.getElementById('txtImportType').value;
      const raw = document.getElementById('txtImportArea').value;
      if (!deckId) return UI.toast('Select a target deck', 'error');

      const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
      const batch = [];
      for (const line of lines) {
        const sep = line.includes('\t') ? '\t' : ';';
        const parts = line.split(sep);
        if (parts.length < 2) continue;
        const front = Utils.escapeHtml(parts[0].trim());
        const back = Utils.escapeHtml(parts.slice(1).join(sep).trim());
        if (!front || !back) continue;
        batch.push({ deckId, type, front, back, tags: [] });
      }
      const imported = await Store.createNotesBatch(batch);
      document.getElementById('txtImportArea').value = '';
      UI.toast(`Imported ${imported} note(s)`, imported ? 'info' : 'error');
      if (UI.currentView === 'decks') DecksView.render();
      if (UI.currentView === 'overview' && DecksView.overviewDeckId) DecksView.openOverview(DecksView.overviewDeckId, { pushHistory: false });
      if (UI.currentView === 'browser') BrowserView.render();
    },

    exportDeckPackage(onlyDeckId = null) {
      const targetId = onlyDeckId !== null ? onlyDeckId : document.getElementById('exportDeckSelect').value;
      const allowed = targetId ? new Set(Store.getDescendantDeckIds(targetId)) : null;
      const decks = Store.decks.filter(d => !allowed || allowed.has(d.id));
      const notes = Store.notes
        .filter(n => !allowed || allowed.has(n.deckId))
        .map(n => {
          const d = Store.getDeckById(n.deckId);
          return {
            deck: d ? d.name : 'Default',
            type: n.type,
            front: n.front,
            back: n.back,
            tags: n.tags || []
          };
        });

      const deckObj = targetId ? Store.getDeckById(targetId) : null;
      const slug = deckObj ? deckObj.name.replace(/[^a-z0-9_-]+/gi, '_') : 'all-decks';
      const payload = {
        format: 'AnkiCloneDeckPackage',
        version: 1,
        exportedAt: new Date().toISOString(),
        decks: decks.map(d => ({ id: d.id, name: d.name, settings: d.settings })),
        notes
      };
      Utils.downloadFile(JSON.stringify(payload, null, 2), `${slug}-${Utils.dateKey()}.json`);
      UI.toast(`Exported ${notes.length} note(s)`);
    },

    exportAnkiTxt(onlyDeckId = null) {
      const targetId = onlyDeckId !== null ? onlyDeckId : document.getElementById('exportDeckSelect').value;
      const allowed = targetId ? new Set(Store.getDescendantDeckIds(targetId)) : null;
      const header = [
        '#separator:tab',
        '#html:true',
        '#deck column:1',
        '#notetype column:2',
        '#tags column:5'
      ];
      const rows = Store.notes
        .filter(n => !allowed || allowed.has(n.deckId))
        .map(n => {
          const deck = Store.getDeckById(n.deckId);
          const clean = s => {
            const v = String(s || '').replace(/\t/g, ' ').replace(/\r?\n/g, '<br>');
            return v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v;
          };
          return [
            clean(deck ? deck.name : 'Default'),
            clean(n.type),
            clean(n.front),
            clean(n.back),
            clean((n.tags || []).join(' '))
          ].join('\t');
        });
      Utils.downloadFile('\uFEFF' + [...header, ...rows].join('\n'), `anki-notes-${Utils.dateKey()}.txt`, 'text/plain;charset=utf-8');
      UI.toast('Anki .txt exported');
    },

    exportCSV(onlyDeckId = null) {
      const targetId = onlyDeckId !== null ? onlyDeckId : document.getElementById('exportDeckSelect').value;
      const allowed = targetId ? new Set(Store.getDescendantDeckIds(targetId)) : null;
      const header = ['deck', 'type', 'front', 'back', 'tags'].join(',');
      const lines = Store.notes
        .filter(n => !allowed || allowed.has(n.deckId))
        .map(n => {
          const deck = Store.getDeckById(n.deckId);
          return [
            Utils.toCSVCell(deck ? deck.name : ''),
            Utils.toCSVCell(n.type),
            Utils.toCSVCell(n.front),
            Utils.toCSVCell(n.back),
            Utils.toCSVCell((n.tags || []).join(' '))
          ].join(',');
        });
      Utils.downloadFile('\uFEFF' + [header, ...lines].join('\n'), `anki-notes-${Utils.dateKey()}.csv`, 'text/csv;charset=utf-8');
      UI.toast('CSV exported');
    },

    async downloadBackup() {
      const payload = {
        app: 'FlashCardsPWA',
        version: 1,
        exportedAt: new Date().toISOString(),
        decks: await DB.getAll('decks'),
        notes: await DB.getAll('notes'),
        cards: await DB.getAll('cards'),
        reviews: await DB.getAll('reviews')
      };
      Utils.downloadFile(JSON.stringify(payload), `anki-full-backup-${Utils.dateKey()}.json`);
      Store.clearDirty();
      UI.toast('Full backup downloaded');
    },

    async restoreBackup(file) {
      if (!file) return;
      if (!confirm('Your current collection will be replaced by the backup file. Continue?')) return;
      try {
        const data = JSON.parse(await file.text());
        if (!Array.isArray(data.decks) || !Array.isArray(data.cards)) {
          throw new Error('Invalid backup format');
        }
        const safeNotes = (data.notes || []).map(n => ({
          ...n,
          front: Utils.sanitizeHtml(n.front || ''),
          back: Utils.sanitizeHtml(n.back || '')
        }));
        await Promise.all([
          DB.clear('decks'),
          DB.clear('notes'),
          DB.clear('cards'),
          DB.clear('reviews')
        ]);
        await DB.putMany('decks', data.decks || []);
        await DB.putMany('notes', safeNotes);
        await DB.putMany('cards', data.cards || []);
        await DB.putMany('reviews', data.reviews || []);
        await Store.loadAll();
        Store.clearDirty();
        BrowserView.selectedIds.clear();
        StudyView.undoStack = [];
        StudyView.updateUndoButtons();
        UI.closeModal('modalIO');
        UI.toast('Backup restored');
        UI.showView('decks', { pushHistory: false });
      } catch (err) {
        console.error(err);
        UI.toast('Failed to restore backup', 'error');
      }
    }
  };

  /* =======================================================
     MODULE 12: PWA & OFFLINE DIAGNOSTICS
     ======================================================= */
  const PWA = {
    deferredPrompt: null,
    swActive: false,
    persisted: false,

    generateAppleTouchIcon() {
      try {
        const size = 180;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(0, 0, size, size);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        const cx = size / 2, cy = size / 2, spikes = 5, outerR = 58, innerR = 25;
        let rot = (Math.PI / 2) * 3;
        const step = Math.PI / spikes;
        ctx.moveTo(cx, cy - outerR);
        for (let i = 0; i < spikes; i++) {
          ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
          rot += step;
          ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
          rot += step;
        }
        ctx.closePath();
        ctx.fill();
        const link = document.getElementById('appleTouchIcon');
        if (link) link.href = canvas.toDataURL('image/png');
      } catch (_) {}
    },

    updateOnlineBadge() {
      const badge = document.getElementById('offlineBadge');
      if (badge) badge.classList.toggle('hidden', navigator.onLine);
    },

    async refreshOfflineStatus() {
      const stNet = document.getElementById('stNetwork');
      const stCache = document.getElementById('stCache');
      const stStorage = document.getElementById('stStorage');
      if (!stNet) return;

      stNet.textContent = navigator.onLine ? 'Online' : 'Offline (working locally)';
      stNet.className = navigator.onLine ? 'status-ok' : 'status-warn';

      if ('serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          this.swActive = Boolean(reg && (reg.active || reg.waiting || reg.installing));
          stCache.textContent = this.swActive ? 'Ready for offline use' : 'Not cached yet (open via HTTPS)';
          stCache.className = this.swActive ? 'status-ok' : 'status-warn';
        } catch (_) {
          stCache.textContent = 'Unavailable in this context';
          stCache.className = 'status-warn';
        }
      } else {
        stCache.textContent = 'Not supported by browser';
        stCache.className = 'status-warn';
      }

      if (navigator.storage && navigator.storage.persisted) {
        try {
          this.persisted = await navigator.storage.persisted();
        } catch (_) {}
      }
      stStorage.textContent = `IndexedDB (${Store.cards.length} cards${this.persisted ? ', persistent' : ''})`;
      stStorage.className = 'status-ok';
    },

    init() {
      this.generateAppleTouchIcon();
      this.updateOnlineBadge();

      window.addEventListener('online', () => {
        this.updateOnlineBadge();
        this.refreshOfflineStatus();
      });
      window.addEventListener('offline', () => {
        this.updateOnlineBadge();
        this.refreshOfflineStatus();
        UI.toast('Offline mode — all your decks remain available');
      });

      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().then(ok => { this.persisted = ok; }).catch(() => {});
      }

      if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
        navigator.serviceWorker.register('./sw.js').then(() => {
          this.swActive = true;
        }).catch(() => {});
      }

      const menuInstall = document.getElementById('menuInstallApp');
      window.addEventListener('beforeinstallprompt', e => {
        e.preventDefault();
        this.deferredPrompt = e;
        if (menuInstall) menuInstall.classList.remove('hidden');
      });
    },

    async promptInstall() {
      if (!this.deferredPrompt) return;
      this.deferredPrompt.prompt();
      await this.deferredPrompt.userChoice;
      this.deferredPrompt = null;
      const menuInstall = document.getElementById('menuInstallApp');
      if (menuInstall) menuInstall.classList.add('hidden');
    }
  };

  /* =======================================================
     EVENT BINDINGS & CROSS-PLATFORM CONTROLS
     ======================================================= */
  function bindEvents() {
    // Menubar dropdowns
    document.querySelectorAll('.menu-item').forEach(item => {
      const trigger = item.querySelector('.menu-trigger');
      const dropdown = item.querySelector('.menu-dropdown');
      trigger.addEventListener('click', e => {
        e.stopPropagation();
        const wasOpen = item.classList.contains('open');
        UI.closeAllPopovers();
        if (!wasOpen) {
          item.classList.add('open');
          trigger.setAttribute('aria-expanded', 'true');
          dropdown.classList.remove('hidden');
        }
      });
    });

    document.querySelectorAll('.menu-dropdown [data-cmd]').forEach(btn => {
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.cmd;
        UI.closeAllPopovers();
        if (cmd === 'import') IO.openModal('import');
        else if (cmd === 'export') IO.openModal('export');
        else if (cmd === 'backup') IO.downloadBackup();
        else if (cmd === 'restore' || cmd === 'offlineInfo') IO.openModal('backup');
        else if (cmd === 'undo') StudyView.undo();
        else if (cmd === 'toggleTheme') UI.toggleTheme();
        else if (cmd === 'zoomIn') UI.setZoom(UI.zoomLevel + 0.1);
        else if (cmd === 'zoomOut') UI.setZoom(UI.zoomLevel - 0.1);
        else if (cmd === 'zoomReset') UI.setZoom(1);
        else if (cmd === 'createDeck') DecksView.openCreateModal();
        else if (cmd === 'checkDb') {
          UI.toast(`Database OK: ${Store.decks.length} decks, ${Store.notes.length} notes, ${Store.cards.length} cards`);
        } else if (cmd === 'installApp') PWA.promptInstall();
        else if (cmd === 'shortcuts') UI.openModal('modalShortcuts');
        else if (cmd === 'about') UI.toast('Anki Desktop Web Clone (100% Offline IndexedDB + SM-2)');
      });
    });

    // Global click closes popovers
    document.addEventListener('click', e => {
      if (!e.target.closest('.menu-item') && !e.target.closest('#deckGearMenu') && !e.target.closest('.deck-gear-btn') && !e.target.closest('.more-menu-wrap')) {
        UI.closeAllPopovers();
      }
    });

    // Window-wide Drag & Drop for importing flashcard files
    let dragDepth = 0;
    const dropOverlay = document.getElementById('dropOverlay');
    window.addEventListener('dragenter', e => {
      if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
        e.preventDefault();
        dragDepth++;
        dropOverlay.classList.remove('hidden');
      }
    });
    window.addEventListener('dragover', e => {
      if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
        e.preventDefault();
      }
    });
    const hideDropOverlay = () => {
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
    };
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropOverlay.classList.add('hidden');
    });
    window.addEventListener('dragend', hideDropOverlay);
    window.addEventListener('blur', hideDropOverlay);
    dropOverlay.addEventListener('click', hideDropOverlay);
    window.addEventListener('drop', e => {
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        e.preventDefault();
        IO.openModal('import');
        IO.stageFilesForImport(e.dataTransfer.files);
      }
    });

    // Centered Pill Toolbar
    document.querySelectorAll('.toolbar-link').forEach(btn => {
      btn.addEventListener('click', () => {
        const nav = btn.dataset.nav;
        if (nav === 'add') NoteEditor.openCreate();
        else if (nav === 'sync') IO.openModal('backup');
        else UI.showView(nav);
      });
    });

    // Modal close buttons & backdrop
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => UI.closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // Decks View & Bottom Bar
    document.getElementById('btnCreateDeck').addEventListener('click', () => DecksView.openCreateModal());
    document.getElementById('btnDecksImport').addEventListener('click', () => IO.openModal('import'));
    document.getElementById('btnDecksExport').addEventListener('click', () => IO.openModal('export'));
    document.getElementById('btnSaveDeck').addEventListener('click', () => DecksView.saveDeck());
    document.getElementById('deckNameInput').addEventListener('keydown', e => {
      if (e.key === 'Enter') DecksView.saveDeck();
    });
    document.getElementById('btnSaveDeckSettings').addEventListener('click', () => DecksView.saveSettings());

    document.getElementById('deckList').addEventListener('click', e => {
      const btn = e.target.closest('button[data-action]');
      if (btn) {
        const action = btn.dataset.action;
        if (action === 'toggle') {
          const name = btn.dataset.name;
          if (Store.collapsedDecks.has(name)) Store.collapsedDecks.delete(name);
          else Store.collapsedDecks.add(name);
          DecksView.render();
        } else if (action === 'open') {
          DecksView.openOverview(btn.dataset.id);
        } else if (action === 'gear') {
          e.stopPropagation();
          DecksView.openGearMenu(btn.dataset.id, btn);
        }
        return;
      }
      const row = e.target.closest('.deck-row[data-row-id]');
      if (row) DecksView.openOverview(row.dataset.rowId);
    });

    // Deck Gear Popover Menu
    document.getElementById('deckGearMenu').addEventListener('click', async e => {
      const btn = e.target.closest('[data-gear-cmd]');
      if (!btn || !DecksView.gearDeckId) return;
      const cmd = btn.dataset.gearCmd;
      const id = DecksView.gearDeckId;
      UI.closeAllPopovers();
      if (cmd === 'rename') DecksView.openRenameModal(id);
      else if (cmd === 'options') DecksView.openSettings(id);
      else if (cmd === 'add') NoteEditor.openCreate(id);
      else if (cmd === 'exportPkg') IO.exportDeckPackage(id);
      else if (cmd === 'exportCsv') IO.exportCSV(id);
      else if (cmd === 'delete') {
        const deck = Store.getDeckById(id);
        if (deck && confirm(`Delete deck "${deck.name}" and all of its cards (including subdecks)?`)) {
          await Store.deleteDeckCascade(id);
          UI.toast('Deck deleted');
          DecksView.render();
        }
      }
    });

    // Deck Overview
    document.getElementById('btnOverviewBack').addEventListener('click', () => UI.showView('decks'));
    document.getElementById('btnStudyNow').addEventListener('click', () => {
      if (DecksView.overviewDeckId) StudyView.start(DecksView.overviewDeckId);
    });
    document.getElementById('btnOverviewOptions').addEventListener('click', () => {
      if (DecksView.overviewDeckId) DecksView.openSettings(DecksView.overviewDeckId);
    });
    document.getElementById('btnOverviewRename').addEventListener('click', () => {
      if (DecksView.overviewDeckId) DecksView.openRenameModal(DecksView.overviewDeckId);
    });
    document.getElementById('btnOverviewAdd').addEventListener('click', () => {
      if (DecksView.overviewDeckId) NoteEditor.openCreate(DecksView.overviewDeckId);
    });

    // Study View
    document.getElementById('btnDoneBack').addEventListener('click', () => UI.showView('decks'));
    document.getElementById('btnDoneUndo').addEventListener('click', () => StudyView.undo());
    document.getElementById('btnShowAnswer').addEventListener('click', () => StudyView.showAnswer());
    document.getElementById('btnEditCurrent').addEventListener('click', () => {
      if (StudyView.currentCard) {
        NoteEditor.openEdit(StudyView.currentCard.noteId, () => StudyView.refreshCurrent());
      }
    });
    document.querySelectorAll('.rate-btn').forEach(btn => {
      btn.addEventListener('click', () => StudyView.answer(parseInt(btn.dataset.rating, 10)));
    });

    document.getElementById('btnStudyMore').addEventListener('click', e => {
      e.stopPropagation();
      const menu = document.getElementById('studyMoreMenu');
      const isHidden = menu.classList.contains('hidden');
      UI.closeAllPopovers();
      if (isHidden) {
        menu.classList.remove('hidden');
        e.currentTarget.setAttribute('aria-expanded', 'true');
      }
    });

    document.getElementById('studyMoreMenu').addEventListener('click', e => {
      const flagBtn = e.target.closest('[data-flag]');
      if (flagBtn) {
        StudyView.setFlag(parseInt(flagBtn.dataset.flag, 10));
        return;
      }
      const cmdBtn = e.target.closest('[data-study-cmd]');
      if (!cmdBtn) return;
      const cmd = cmdBtn.dataset.studyCmd;
      if (cmd === 'undo') StudyView.undo();
      else if (cmd === 'bury') StudyView.buryCurrent();
      else if (cmd === 'suspend') StudyView.suspendCurrent();
      else if (cmd === 'info') StudyView.showCardInfo();
      else if (cmd === 'options' && StudyView.deckId) {
        UI.closeAllPopovers();
        DecksView.openSettings(StudyView.deckId);
      } else if (cmd === 'delete') StudyView.deleteCurrentNote();
    });

    // Note Editor
    ['noteFront', 'noteBack'].forEach(id => {
      const el = document.getElementById(id);
      el.addEventListener('focus', () => { NoteEditor.lastFocusedEditor = el; });
      el.addEventListener('keyup', () => NoteEditor.captureSelection());
      el.addEventListener('mouseup', () => NoteEditor.captureSelection());
      el.addEventListener('touchend', () => NoteEditor.captureSelection());
    });
    document.addEventListener('selectionchange', () => {
      if (!document.getElementById('modalNote').classList.contains('hidden')) {
        NoteEditor.captureSelection();
      }
    });
    document.getElementById('noteTypeSelect').addEventListener('change', () => NoteEditor.updateLabels());
    document.getElementById('btnSaveNote').addEventListener('click', () => NoteEditor.save(false));
    document.getElementById('btnSaveNoteAddAnother').addEventListener('click', () => NoteEditor.save(true));
    document.getElementById('btnInsertCloze').addEventListener('mousedown', e => e.preventDefault());
    document.getElementById('btnInsertCloze').addEventListener('click', () => NoteEditor.insertCloze());
    document.getElementById('rteImageInput').addEventListener('change', e => {
      NoteEditor.insertImage(e.target.files[0]);
      e.target.value = '';
    });
    document.querySelectorAll('.rte-btn[data-cmd]').forEach(btn => {
      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.addEventListener('click', () => {
        NoteEditor.restoreSelection();
        document.execCommand(btn.dataset.cmd, false, null);
        NoteEditor.captureSelection();
      });
    });

    // Browser
    document.getElementById('btnToggleSidebar').addEventListener('click', () => UI.openSidebar());
    document.getElementById('btnCloseSidebar').addEventListener('click', () => UI.closeSidebar());
    document.getElementById('sidebarBackdrop').addEventListener('click', () => UI.closeSidebar());
    document.getElementById('btnBrowserAdd').addEventListener('click', () => NoteEditor.openCreate());
    document.getElementById('browserSearch').addEventListener('input', () => {
      BrowserView.activeSidebarFilter = document.getElementById('browserSearch').value.trim();
      BrowserView.render();
    });
    document.getElementById('browserSidebar').addEventListener('click', e => {
      const item = e.target.closest('.sidebar-item[data-bfilter]');
      if (!item) return;
      BrowserView.activeSidebarFilter = item.dataset.bfilter;
      document.getElementById('browserSearch').value = item.dataset.bfilter;
      UI.closeSidebar();
      BrowserView.render();
    });
    document.getElementById('browserSelectAll').addEventListener('change', e => {
      document.querySelectorAll('.row-check').forEach(ch => {
        ch.checked = e.target.checked;
        if (e.target.checked) BrowserView.selectedIds.add(ch.dataset.id);
        else BrowserView.selectedIds.delete(ch.dataset.id);
      });
      BrowserView.updateBulkBar();
    });
    document.querySelectorAll('.browser-table th.sortable').forEach(th => {
      th.addEventListener('click', () => {
        const f = th.dataset.sort;
        if (BrowserView.sortField === f) BrowserView.sortDir *= -1;
        else {
          BrowserView.sortField = f;
          BrowserView.sortDir = 1;
        }
        BrowserView.render();
      });
    });
    document.getElementById('browserBody').addEventListener('click', async e => {
      if (e.target.classList.contains('row-check')) {
        const id = e.target.dataset.id;
        if (e.target.checked) BrowserView.selectedIds.add(id);
        else BrowserView.selectedIds.delete(id);
        BrowserView.updateBulkBar();
        return;
      }
      const editBtn = e.target.closest('[data-bedit]');
      if (editBtn) {
        NoteEditor.openEdit(editBtn.dataset.bedit, () => BrowserView.render());
        return;
      }
      const delBtn = e.target.closest('[data-bdel]');
      if (delBtn && confirm('Delete this card?')) {
        await Store.deleteCards([delBtn.dataset.bdel]);
        BrowserView.selectedIds.delete(delBtn.dataset.bdel);
        BrowserView.render();
      }
    });
    document.getElementById('btnBulkMove').addEventListener('click', () => BrowserView.bulkMove());
    document.getElementById('btnBulkTag').addEventListener('click', () => BrowserView.bulkAddTag());
    document.getElementById('btnBulkSuspend').addEventListener('click', () => BrowserView.bulkToggleSuspend());
    document.getElementById('btnBulkUnbury').addEventListener('click', () => BrowserView.bulkUnbury());
    document.getElementById('btnBulkDelete').addEventListener('click', () => BrowserView.bulkDelete());

    // IO Modal
    document.querySelectorAll('.io-tab').forEach(tab => {
      tab.addEventListener('click', () => IO.switchTab(tab.dataset.iotab));
    });
    document.getElementById('fileImportInput').addEventListener('change', e => {
      IO.stageFilesForImport(e.target.files);
      e.target.value = '';
    });
    document.getElementById('fileImportDeck').addEventListener('change', () => IO.reparsePendingFiles());
    document.getElementById('fileImportType').addEventListener('change', () => IO.reparsePendingFiles());
    document.getElementById('btnConfirmFileImport').addEventListener('click', () => IO.confirmFileImport());
    document.getElementById('btnCancelFileImport').addEventListener('click', () => IO.clearImportPreview());
    document.getElementById('btnImportText').addEventListener('click', () => IO.importText());
    document.getElementById('btnExportPackage').addEventListener('click', () => IO.exportDeckPackage());
    document.getElementById('btnExportAnkiTxt').addEventListener('click', () => IO.exportAnkiTxt());
    document.getElementById('btnExportCSV').addEventListener('click', () => IO.exportCSV());
    document.getElementById('btnBackupCreate').addEventListener('click', () => IO.downloadBackup());
    document.getElementById('btnBackupRestore').addEventListener('change', e => {
      IO.restoreBackup(e.target.files[0]);
      e.target.value = '';
    });

    // Android Back button & iOS swipe-back navigation
    window.addEventListener('popstate', e => {
      if (UI.hasOpenModal()) {
        document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(m => m.classList.add('hidden'));
        return;
      }
      const st = e.state;
      if (st && st.view === 'overview' && st.deckId && Store.getDeckById(st.deckId)) {
        DecksView.openOverview(st.deckId, { pushHistory: false });
      } else if (st && st.view === 'study' && st.deckId && Store.getDeckById(st.deckId)) {
        StudyView.start(st.deckId, { pushHistory: false });
      } else if (st && ['decks', 'browser', 'stats'].includes(st.view)) {
        UI.showView(st.view, { pushHistory: false });
      } else {
        UI.showView('decks', { pushHistory: false });
      }
    });

    // Responsive Retina chart redraw
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      UI.closeAllPopovers();
      if (UI.currentView === 'stats' && StatsView.lastByDay) {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => StatsView.draw30DaysChart(StatsView.lastByDay), 120);
      }
    });

    // Global & Anki Desktop Keyboard Shortcuts
    document.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'Escape') {
        UI.closeAllPopovers();
        UI.closeSidebar();
        document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(m => m.classList.add('hidden'));
        return;
      }

      if (!document.getElementById('modalNote').classList.contains('hidden')) {
        if (mod && e.key === 'Enter') {
          e.preventDefault();
          NoteEditor.save(false);
        } else if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
          e.preventDefault();
          NoteEditor.insertCloze();
        }
        return;
      }

      if (UI.hasOpenModal()) return;

      const inEditable = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable;
      if (inEditable) return;

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        StudyView.undo();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        IO.openModal('import');
        return;
      }
      if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        IO.openModal('export');
        return;
      }
      if (mod && UI.currentView === 'study' && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        StudyView.setFlag(parseInt(e.key, 10));
        return;
      }
      if (mod && UI.currentView === 'study' && StudyView.currentCard && e.key === 'Delete') {
        e.preventDefault();
        StudyView.deleteCurrentNote();
        return;
      }
      if (mod) return;

      const key = e.key.toLowerCase();

      if (key === 'd') { e.preventDefault(); UI.showView('decks'); return; }
      if (key === 'a') { e.preventDefault(); NoteEditor.openCreate(); return; }
      if (key === 'b') { e.preventDefault(); UI.showView('browser'); return; }
      if (key === 't') { e.preventDefault(); UI.showView('stats'); return; }
      if (key === 'y') { e.preventDefault(); IO.openModal('backup'); return; }

      if (UI.currentView === 'overview') {
        if (e.code === 'Space' || e.key === 'Enter') {
          e.preventDefault();
          if (DecksView.overviewDeckId) StudyView.start(DecksView.overviewDeckId);
        } else if (key === 'o' && DecksView.overviewDeckId) {
          e.preventDefault();
          DecksView.openSettings(DecksView.overviewDeckId);
        }
        return;
      }

      if (UI.currentView === 'study' && key === 'z') {
        e.preventDefault();
        StudyView.undo();
        return;
      }

      if (UI.currentView === 'study' && StudyView.currentCard) {
        if (e.code === 'Space' || e.key === 'Enter') {
          e.preventDefault();
          if (!StudyView.showingAnswer) StudyView.showAnswer();
          else StudyView.answer(3);
        } else if (StudyView.showingAnswer && ['1', '2', '3', '4'].includes(e.key)) {
          e.preventDefault();
          StudyView.answer(parseInt(e.key, 10));
        } else if (key === 'e') {
          e.preventDefault();
          NoteEditor.openEdit(StudyView.currentCard.noteId, () => StudyView.refreshCurrent());
        } else if (e.key === '-') {
          e.preventDefault();
          StudyView.buryCurrent();
        } else if (e.key === '@') {
          e.preventDefault();
          StudyView.suspendCurrent();
        } else if (key === 'i') {
          e.preventDefault();
          StudyView.showCardInfo();
        } else if (key === 'o' && StudyView.deckId) {
          e.preventDefault();
          DecksView.openSettings(StudyView.deckId);
        }
      }
    });
  }

  async function init() {
    UI.applyPlatformShortcutLabels();
    try {
      await UI.initTheme();
      await Store.loadAll();
    } catch (err) {
      console.error('Database init failed:', err);
      UI.toast('Local storage is unavailable in this browser mode', 'error');
    }
    try {
      history.replaceState({ view: 'decks', deckId: null }, '');
    } catch (_) {}
    bindEvents();
    DecksView.render();
    StudyView.updateUndoButtons();
    PWA.init();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
