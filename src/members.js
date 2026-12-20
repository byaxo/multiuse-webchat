'use strict';

// Socket.IO subscriptions include background channels.
// Keep the viewed channel in memory per tab, never in SQLite.
module.exports = function createMembers(io, db, isAdmin) {
  const IDLE = 5 * 60 * 1000;
  let revision = 0;
  let pending;

  function snapshot() {
    const users = new Map();
    for (const socket of io.of('/').sockets.values()) {
      const current = socket.data.view;
      if (!current) continue;
      const id = socket.data.user.id;
      const previous = users.get(id);
      // Prefer a visible tab, then the most recent interaction.
      if (!previous || (current.active !== previous.active ? current.active : current.revision > previous.revision)) {
        users.set(id, current);
      }
    }
    return users;
  }

  function changed() {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      const active = [...snapshot().values()].filter(view => view.active).length;
      // Only broadcast a count. The API filters channel details for each viewer.
      io.emit('members-changed', { active });
    }, 180);
  }

  function connect(socket) {
    const user = socket.data.user;
    const view = socket.data.view = { active: false, roomId: null, at: null, revision: 0 };
    let timer, persisted = 0;
    let windowStart = 0, events = 0;

    function persist() {
      if (!view.at || view.at <= persisted) return;
      db.recordActivity(user.id, view.at);
      persisted = view.at;
    }

    function away() {
      clearTimeout(timer);
      if (!view.active) return;
      view.active = false;
      view.roomId = null;
      view.revision = ++revision;
      persist();
      changed();
    }

    socket.on('view-room', (payload) => {
      const now = Date.now();
      if (now - windowStart >= 10000) { windowStart = now; events = 0; }
      if (++events > 50 || typeof payload?.active !== 'boolean') return;
      if (!payload.active) { away(); return; }
      const slug = payload.room;
      if (slug !== null && (typeof slug !== 'string' || !/^[a-z0-9-]{1,30}$/.test(slug))) return;
      const room = slug === null ? null : db.getRoom(slug);
      if (slug !== null && (!room || !socket.rooms.has('room:' + slug) ||
          (!isAdmin(user) && !db.hasRoomAccess(user.id, slug)))) return;

      const previous = snapshot().get(user.id);
      if (!previous?.active || previous.roomId !== (room?.id ?? null)) changed();
      view.active = true;
      view.roomId = room?.id ?? null;
      view.at = now;
      view.revision = ++revision;
      if (now - persisted >= 60000) persist();
      clearTimeout(timer);
      timer = setTimeout(away, IDLE);
    });
    socket.on('disconnect', () => {
      clearTimeout(timer);
      persist();
      changed();
    });
    changed();
  }

  function list(viewer) {
    const admin = isAdmin(viewer);
    const rooms = admin ? db.getRooms() : db.getRoomsForUser(viewer.id);
    const visible = new Map(rooms.map(room => [room.id, room.slug]));
    const users = snapshot();
    return db.listMembers(viewer.id, admin).map(member => {
      const view = users.get(member.id);
      const slug = view?.active && visible.get(view.roomId);
      const canShowRoom = slug && (isAdmin(member) || db.hasRoomAccess(member.id, slug));
      return {
        id: member.id, username: member.username, displayName: member.displayName, color: member.color,
        canViewProfile: !!member.canViewProfile,
        avatar: member.canViewProfile && member.avatar ? '/profile-uploads/' + member.avatar : null,
        status: member.disabled ? 'disabled' : !view ? 'offline' : view.active ? 'online' : 'away',
        room: canShowRoom ? slug : null,
        lastActive: view?.active ? null : member.lastActive,
      };
    });
  }

  return { connect, list, changed };
};
