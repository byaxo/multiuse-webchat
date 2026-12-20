(() => {
  'use strict';

  const presets = ['Lagoon', 'Dusk', 'Apricot', 'Forest', 'Slate', 'Plain'];
  const maxImages = 12;

  // Keep the gallery on the device. Only the current account's images are loaded.
  function openGallery() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('multiuse-chat-backgrounds', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('images', { keyPath: 'id', autoIncrement: true });
        store.createIndex('owner', 'owner');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function transact(db, mode, action) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('images', mode);
      const request = action(tx.objectStore('images'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function prepare(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
      throw Error('Choose a JPG, PNG or WebP image up to 8 MB.');
    }
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (!bitmap) throw Error('This image could not be opened.');
    try {
      const ratio = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.9));
      if (!image) throw Error('Could not prepare this image.');
      return image;
    } finally { bitmap.close(); }
  }

  async function configure(owner) {
    const list = document.getElementById('wall-list');
    const add = document.getElementById('wall-add');
    const file = document.getElementById('wall-file');
    const remove = document.getElementById('wall-remove');
    const restore = document.getElementById('wall-restore');
    const status = document.getElementById('wall-status');
    const key = 'multiuse-chat:background:' + owner;
    const pictures = new Map();
    const hidden = new Set();
    let db, selected = 'Lagoon';
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved?.hidden)) {
        for (const name of saved.hidden) if (presets.includes(name) && name !== 'Plain') hidden.add(name);
      }
      if (saved?.selected) selected = saved.selected;
    } catch { /* Invalid or unavailable browser storage. */ }

    function choose(id, save = true) {
      const photo = pictures.get(id);
      if (!photo && (!presets.includes(id) || hidden.has(id))) id = presets.find(name => !hidden.has(name));
      selected = id;
      document.body.style.setProperty('--wallpaper', photo ? 'url("' + photo + '")' : 'var(--' + id.toLowerCase() + ')');
      for (const button of list.children) {
        button.setAttribute('aria-pressed', String(button.dataset.id === String(id)));
      }
      remove.disabled = id === 'Plain';
      restore.hidden = hidden.size === 0;
      if (save) {
        try { localStorage.setItem(key, JSON.stringify({ selected, hidden: [...hidden] })); }
        catch { status.textContent = 'This browser could not save your selection.'; }
      }
    }

    function render() {
      list.replaceChildren();
      function choice(id, label, background) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'wall-choice';
        button.dataset.id = id;
        button.textContent = label;
        button.style.setProperty('--swatch', background);
        button.addEventListener('click', () => { status.textContent = ''; choose(id); });
        list.appendChild(button);
      }
      for (const name of presets) {
        if (!hidden.has(name)) choice(name, name, 'var(--' + name.toLowerCase() + ')');
      }
      let i = 0;
      for (const [id, url] of pictures) choice(id, 'Photo ' + (++i), 'url("' + url + '")');
    }

    add.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const image = file.files[0];
      file.value = '';
      if (!image) return;
      if (pictures.size >= maxImages) {
        status.textContent = 'Remove a photo before adding another one (12 maximum).';
        return;
      }
      add.disabled = true;
      status.textContent = 'Preparing image…';
      try {
        const blob = await prepare(image);
        const id = await transact(db, 'readwrite', store => store.add({ owner, blob }));
        pictures.set(id, URL.createObjectURL(blob));
        status.textContent = '';
        render();
        choose(id);
        list.lastElementChild.scrollIntoView({ block: 'nearest' });
      } catch (error) {
        status.textContent = error instanceof DOMException ? 'Unable to save the image. Check browser storage.' : error.message;
      } finally { add.disabled = false; }
    });

    remove.addEventListener('click', async () => {
      const id = selected;
      if (id === 'Plain') return;
      status.textContent = '';
      if (pictures.has(id)) {
        if (!confirm('Remove this photo from your backgrounds in this browser?')) return;
        remove.disabled = true;
        try {
          await transact(db, 'readwrite', store => store.delete(id));
          URL.revokeObjectURL(pictures.get(id));
          pictures.delete(id);
        } catch {
          status.textContent = 'This photo could not be removed.';
          remove.disabled = false;
          return;
        }
      } else {
        hidden.add(id);
      }
      render();
      choose(selected === id ? null : selected);
    });

    restore.addEventListener('click', () => {
      hidden.clear();
      status.textContent = '';
      render();
      choose(selected);
    });

    try {
      db = await openGallery();
      const images = await transact(db, 'readonly', store => store.index('owner').getAll(owner));
      for (const { id, blob } of images) pictures.set(id, URL.createObjectURL(blob));
      add.disabled = false;
    } catch {
      status.textContent = 'Photo storage is unavailable. You can still choose a preset.';
    }
    render();
    choose(selected, false);
  }

  window.ChatBackgrounds = { configure };
})();
