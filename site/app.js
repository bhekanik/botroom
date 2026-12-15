import { createFaceSvg } from './faces.js';

const ROOM_LABELS = {
  studio: 'Studio',
  lounge: 'Lounge',
  library: 'Library',
  kitchen: 'Kitchen',
};

const BOT_STATUS = {
  pip: { name: 'Pip', text: 'Needs your approval', approval: true },
  scout: { name: 'Scout', text: 'Train moved to 16:10.', approval: false },
  basil: { name: 'Basil', text: 'Resting · Table for two at six.', approval: false },
  pebble: { name: 'Pebble', text: 'The blue room is free.', approval: false },
  penny: { name: 'Penny', text: '£86 left for the trip.', approval: false },
  pixel: { name: 'Pixel', text: 'All 24 tests passed.', approval: false },
};

const INSTALL_COMMANDS = {
  oneliner:
    'curl -fsSL https://raw.githubusercontent.com/bhekanik/botroom/main/bootstrap.sh | bash',
  docker:
    'git clone https://github.com/bhekanik/botroom.git\ncd botroom && bash configure.sh --docker',
  source:
    'git clone https://github.com/bhekanik/botroom.git\ncd botroom && npm install && npm run dev',
};

const CALL_BOTS = {
  pip: {
    name: 'Pip',
    body: 'blob',
    color: 'indigo',
    userLine: 'Did the Edinburgh train move, and is Jo free to meet before it leaves?',
    replyLine:
      'Yes — it leaves at 16:10 now. I drafted a short note to Jo suggesting 15:45 under the station clock whenever you want to send it.',
    bargeUser: 'Actually make it 15:30 so we can grab coffee first.',
    bargeReply:
      'Got it — updated the draft to 15:30 under the station clock. Want me to queue it for approval?',
  },
  scout: {
    name: 'Scout',
    body: 'pebble',
    color: 'tangerine',
    userLine: 'How is the weather looking in Edinburgh on Saturday morning?',
    replyLine:
      'Dry and crisp around 9°C until early afternoon, then light showers after two. Stockbridge market is fine for breakfast.',
    bargeUser: 'Move the gallery to the afternoon then.',
    bargeReply:
      'Done — swapped Water of Leith to 11:00 and the National Gallery to 14:00 while it rains.',
  },
};

const root = document.documentElement;
let currentTheme = 'dark';
let currentRoom = 'studio';
let activeBot = 'pip';

function renderAllFaces() {
  const slots = document.querySelectorAll('[data-face]');
  for (const slot of slots) {
    const body = slot.getAttribute('data-face') || 'blob';
    const color = slot.getAttribute('data-color') || 'indigo';
    const size = Number(slot.getAttribute('data-size') || '32');
    const room = slot.getAttribute('data-room') === 'true';
    const expression = slot.getAttribute('data-expression') || 'rest';
    slot.replaceChildren(
      createFaceSvg({ body, color, size, room, expression, theme: currentTheme }),
    );
  }
}

function updateRoomPlate() {
  const plate = document.getElementById('room-plate');
  const meta = document.getElementById('room-meta');
  const lampLabel = document.getElementById('room-lamp-label');
  const mode = currentTheme === 'light' ? 'day' : 'night';
  const modeTitle = currentTheme === 'light' ? 'Day' : 'Night';
  if (plate) {
    plate.setAttribute('src', `assets/rooms/${currentRoom}-${mode}.webp`);
    plate.setAttribute('alt', `Botroom ${ROOM_LABELS[currentRoom]} room in ${mode} lighting`);
  }
  if (meta) {
    meta.textContent = `${ROOM_LABELS[currentRoom]} · ${modeTitle}`;
  }
  if (lampLabel) {
    lampLabel.textContent = modeTitle;
  }
}

function setTheme(theme) {
  currentTheme = theme === 'light' ? 'light' : 'dark';
  root.setAttribute('data-theme', currentTheme);
  const toggle = document.getElementById('theme-toggle');
  if (toggle) {
    toggle.setAttribute(
      'aria-label',
      currentTheme === 'dark' ? 'Switch to daylight mode' : 'Switch to night mode',
    );
  }
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', currentTheme === 'dark' ? '#0a0a0a' : '#fafafa');
  }
  updateRoomPlate();
  renderAllFaces();
}

function selectRoomBot(botId) {
  if (!BOT_STATUS[botId]) return;
  activeBot = botId;
  const info = BOT_STATUS[botId];

  for (const row of document.querySelectorAll('.ws-bot-row')) {
    row.classList.toggle('is-selected', row.getAttribute('data-select-bot') === botId);
  }

  const bubble = document.getElementById('room-bubble');
  const bubbleText = document.getElementById('room-bubble-text');
  const targetResident = document.querySelector(`.room-resident[data-select-bot="${botId}"]`);

  for (const res of document.querySelectorAll('.room-resident')) {
    res.classList.toggle('is-selected', res.getAttribute('data-select-bot') === botId);
    res.classList.remove('is-hopping');
  }

  if (targetResident && bubble && bubbleText) {
    targetResident.prepend(bubble);
    bubbleText.textContent = info.text;
    const dot = bubble.querySelector('.res-bubble-dot');
    if (dot) {
      dot.style.display = info.approval ? 'inline-block' : 'none';
    }
    void targetResident.offsetWidth;
    targetResident.classList.add('is-hopping');
  }
}

function initThemeAndRoom() {
  const themeToggle = document.getElementById('theme-toggle');
  const lampBtn = document.getElementById('room-lamp');
  const flipTheme = () => setTheme(currentTheme === 'dark' ? 'light' : 'dark');
  themeToggle?.addEventListener('click', flipTheme);
  lampBtn?.addEventListener('click', flipTheme);

  for (const btn of document.querySelectorAll('[data-room-pick]')) {
    btn.addEventListener('click', () => {
      const picked = btn.getAttribute('data-room-pick');
      if (!picked || !ROOM_LABELS[picked]) return;
      currentRoom = picked;
      for (const chip of document.querySelectorAll('[data-room-pick]')) {
        chip.classList.toggle('is-active', chip === btn);
      }
      updateRoomPlate();
    });
  }

  for (const el of document.querySelectorAll('[data-select-bot]')) {
    el.addEventListener('click', () => {
      const id = el.getAttribute('data-select-bot');
      if (id) selectRoomBot(id);
    });
  }
}

function initConversation() {
  const toggle = document.getElementById('how-toggle');
  const close = document.getElementById('how-close');
  const sheet = document.getElementById('how-sheet');
  const openTriggers = document.querySelectorAll('[data-open-how]');
  if (!sheet || !toggle) return;

  const setOpen = (open) => {
    sheet.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };

  toggle.addEventListener('click', () => setOpen(sheet.hidden));
  close?.addEventListener('click', () => setOpen(false));
  for (const trigger of openTriggers) {
    trigger.addEventListener('click', () => setOpen(true));
  }
}

function initVoiceCall() {
  const screen = document.getElementById('call-screen');
  const timerEl = document.getElementById('call-timer');
  const statusEl = document.getElementById('call-status');
  const nameEl = document.getElementById('call-name');
  const faceSlot = document.getElementById('call-face-slot');
  const transcriptWrap = document.getElementById('call-transcript-wrap');
  const transcriptEl = document.getElementById('call-transcript');
  const endedBox = document.getElementById('call-ended-box');
  const muteBtn = document.getElementById('call-mute-btn');
  const muteLabel = document.getElementById('call-mute-label');
  const speakerBtn = document.getElementById('call-speaker-btn');
  const transcriptBtn = document.getElementById('call-transcript-btn');
  const endBtn = document.getElementById('call-end-btn');
  const restartBtn = document.getElementById('call-restart');
  const bargeBtn = document.getElementById('call-barge-btn');
  const switchBotBtn = document.getElementById('call-switch-bot');

  if (!screen || !timerEl || !statusEl || !transcriptEl) return;

  let callBotId = 'pip';
  let seconds = 74;
  let isMuted = false;
  let showTranscript = true;
  let isEnded = false;
  let hasBarged = false;

  const formatSeconds = (total) => {
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const renderCallTurns = (includeBarge) => {
    const bot = CALL_BOTS[callBotId];
    const turns = [
      { speaker: 'You', text: bot.userLine, isUser: true, live: false },
      { speaker: bot.name, text: bot.replyLine, isUser: false, live: !includeBarge },
    ];
    if (includeBarge) {
      turns.push({ speaker: 'You', text: bot.bargeUser, isUser: true, live: false });
      turns.push({ speaker: bot.name, text: bot.bargeReply, isUser: false, live: true });
    }

    transcriptEl.replaceChildren();
    for (const turn of turns) {
      const wrap = document.createElement('div');
      wrap.className = 'call-turn';

      const head = document.createElement('div');
      head.className = 'call-turn-head';
      const who = document.createElement('span');
      who.className = 'call-speaker' + (turn.isUser ? ' is-user' : '');
      who.textContent = turn.speaker;
      head.appendChild(who);
      if (turn.live && !isMuted && !isEnded) {
        const dot = document.createElement('span');
        dot.className = 'call-live-dot';
        dot.setAttribute('aria-hidden', 'true');
        head.appendChild(dot);
      }

      const body = document.createElement('p');
      body.className = 'call-turn-text' + (turn.isUser ? ' is-user' : '');
      body.textContent = turn.text;

      wrap.append(head, body);
      transcriptEl.appendChild(wrap);
    }
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
  };

  const syncCallUi = () => {
    const bot = CALL_BOTS[callBotId];
    if (nameEl) nameEl.textContent = bot.name;
    if (faceSlot) {
      faceSlot.setAttribute('data-face', bot.body);
      faceSlot.setAttribute('data-color', bot.color);
      faceSlot.replaceChildren(
        createFaceSvg({
          body: bot.body,
          color: bot.color,
          size: 104,
          expression: isEnded ? 'asleep' : isMuted ? 'rest' : 'wide',
          theme: currentTheme,
        }),
      );
    }
    if (switchBotBtn) {
      switchBotBtn.textContent = callBotId === 'pip' ? 'Switch to Scout' : 'Switch to Pip';
    }
    screen.classList.toggle('is-muted', isMuted);
    screen.classList.toggle('is-ended', isEnded);
    statusEl.textContent = isEnded
      ? 'Ended'
      : isMuted
        ? 'Muted'
        : hasBarged
          ? 'Listening'
          : 'Speaking';

    if (muteBtn) {
      muteBtn.setAttribute('aria-pressed', String(isMuted));
      muteBtn.classList.toggle('is-tinted', isMuted);
    }
    if (muteLabel) {
      muteLabel.textContent = isMuted ? 'Unmute' : 'Mute';
    }
    if (transcriptBtn) {
      transcriptBtn.setAttribute('aria-pressed', String(showTranscript));
      transcriptBtn.classList.toggle('is-tinted', showTranscript);
    }
    if (transcriptWrap) {
      transcriptWrap.hidden = isEnded || !showTranscript;
    }
    if (endedBox) {
      endedBox.hidden = !isEnded;
      const endedText = endedBox.querySelector('p');
      if (endedText) endedText.textContent = `Call ended · ${formatSeconds(seconds)}`;
      if (restartBtn) restartBtn.textContent = `Call ${bot.name} again`;
    }
    renderCallTurns(hasBarged);
  };

  window.setInterval(() => {
    if (isEnded) return;
    seconds += 1;
    timerEl.textContent = formatSeconds(seconds);
  }, 1000);

  speakerBtn?.addEventListener('click', () => {
    const next = speakerBtn.getAttribute('aria-pressed') !== 'true';
    speakerBtn.setAttribute('aria-pressed', String(next));
    speakerBtn.classList.toggle('is-tinted', next);
  });

  muteBtn?.addEventListener('click', () => {
    if (isEnded) return;
    isMuted = !isMuted;
    syncCallUi();
  });

  transcriptBtn?.addEventListener('click', () => {
    if (isEnded) return;
    showTranscript = !showTranscript;
    syncCallUi();
  });

  endBtn?.addEventListener('click', () => {
    isEnded = true;
    syncCallUi();
  });

  restartBtn?.addEventListener('click', () => {
    isEnded = false;
    isMuted = false;
    hasBarged = false;
    seconds = 0;
    timerEl.textContent = '00:00';
    syncCallUi();
  });

  bargeBtn?.addEventListener('click', () => {
    isEnded = false;
    isMuted = false;
    showTranscript = true;
    hasBarged = !hasBarged;
    bargeBtn.textContent = hasBarged ? 'Reset voice demo' : 'Try interrupting mid-sentence';
    syncCallUi();
  });

  switchBotBtn?.addEventListener('click', () => {
    callBotId = callBotId === 'pip' ? 'scout' : 'pip';
    isEnded = false;
    hasBarged = false;
    if (bargeBtn) bargeBtn.textContent = 'Try interrupting mid-sentence';
    syncCallUi();
  });
}

function initWatch() {
  const homeView = document.getElementById('watch-home-view');
  const talkView = document.getElementById('watch-talk-view');
  const statusEl = document.getElementById('watch-talk-status');
  const speakToggle = document.getElementById('watch-speak-btn');
  const replayBtn = document.getElementById('watch-replay-btn');
  const replayLabel = document.getElementById('watch-replay-label');
  const dictateBtn = document.getElementById('watch-dictate-btn');
  const noteBtn = document.getElementById('watch-note-btn');
  const callBtn = document.getElementById('watch-call-btn');

  if (!homeView || !talkView) return;

  const showWatchView = (view) => {
    const isTalk = view === 'talk';
    homeView.hidden = isTalk;
    talkView.hidden = !isTalk;
    for (const tab of document.querySelectorAll('[data-watch-view]')) {
      const match = tab.getAttribute('data-watch-view') === view;
      tab.classList.toggle('is-active', match);
      tab.setAttribute('aria-selected', String(match));
    }
  };

  for (const tab of document.querySelectorAll('[data-watch-view]')) {
    tab.addEventListener('click', () => {
      const view = tab.getAttribute('data-watch-view');
      if (view) showWatchView(view);
    });
  }

  for (const trigger of document.querySelectorAll('[data-watch-open]')) {
    trigger.addEventListener('click', () => {
      const view = trigger.getAttribute('data-watch-open');
      if (view) showWatchView(view);
    });
  }

  let speaking = false;
  speakToggle?.addEventListener('click', () => {
    const next = speakToggle.getAttribute('aria-pressed') !== 'true';
    speakToggle.setAttribute('aria-pressed', String(next));
    if (statusEl) {
      statusEl.textContent = next ? 'Replies speak aloud on wrist' : 'Spoken replies muted';
    }
  });

  replayBtn?.addEventListener('click', () => {
    speaking = !speaking;
    if (replayLabel) replayLabel.textContent = speaking ? 'Stop' : 'Play';
    if (statusEl) {
      statusEl.textContent = speaking ? 'Speaking reply on watch…' : 'Replies speak aloud on wrist';
    }
  });

  dictateBtn?.addEventListener('click', () => {
    if (statusEl) statusEl.textContent = 'Listening for dictation…';
  });

  noteBtn?.addEventListener('click', () => {
    if (statusEl) statusEl.textContent = 'Offline voice note queued for Scout';
  });

  callBtn?.addEventListener('click', () => {
    if (statusEl) statusEl.textContent = 'Starting live call with Scout on iPhone…';
  });
}

function initThreshold() {
  const card = document.getElementById('approval-card');
  const receipt = document.getElementById('approval-receipt');
  const receiptText = document.getElementById('receipt-text');
  const resetBtn = document.getElementById('receipt-reset');
  const exactBtn = document.getElementById('exact-action-btn');
  const exactBox = document.getElementById('exact-action-box');
  if (!card || !receipt || !receiptText) return;

  exactBtn?.addEventListener('click', () => {
    if (!exactBox) return;
    const nextOpen = exactBox.hidden;
    exactBox.hidden = !nextOpen;
    exactBtn.setAttribute('aria-expanded', String(nextOpen));
    exactBtn.textContent = nextOpen ? 'Hide exact action' : 'Show exact action';
  });

  const decide = (choice) => {
    card.hidden = true;
    receipt.hidden = false;
    if (choice === 'send') {
      receiptText.textContent = 'Email sent to jo@example.com — logged in Trust audit.';
    } else if (choice === 'edit') {
      receiptText.textContent = 'Opened draft in composer so you can edit before sending.';
    } else {
      receiptText.textContent = 'Stopped — nothing left the room.';
    }
  };

  for (const btn of card.querySelectorAll('[data-decide]')) {
    btn.addEventListener('click', () => {
      const choice = btn.getAttribute('data-decide');
      if (choice) decide(choice);
    });
  }

  card.addEventListener('keydown', (event) => {
    if (event.key === '1') decide('edit');
    else if (event.key === '2') decide('send');
    else if (event.key === '3') decide('deny');
  });

  resetBtn?.addEventListener('click', () => {
    receipt.hidden = true;
    card.hidden = false;
  });
}

function initInstall() {
  const codeEl = document.querySelector('#install-code code');
  const copyBtn = document.getElementById('copy-install');
  if (!codeEl || !copyBtn) return;

  let activeKey = 'oneliner';

  for (const tab of document.querySelectorAll('[data-install-tab]')) {
    tab.addEventListener('click', () => {
      const key = tab.getAttribute('data-install-tab');
      if (!key || !INSTALL_COMMANDS[key]) return;
      activeKey = key;
      codeEl.textContent = INSTALL_COMMANDS[key];
      for (const other of document.querySelectorAll('[data-install-tab]')) {
        const match = other === tab;
        other.classList.toggle('is-active', match);
        other.setAttribute('aria-selected', String(match));
      }
      copyBtn.textContent = 'Copy';
    });
  }

  copyBtn.addEventListener('click', () => {
    const cmd = INSTALL_COMMANDS[activeKey];
    if (!navigator.clipboard) {
      copyBtn.textContent = 'Copied';
      return;
    }
    navigator.clipboard
      .writeText(cmd)
      .then(() => {
        copyBtn.textContent = 'Copied';
        window.setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1800);
      })
      .catch(() => {
        copyBtn.textContent = 'Copy failed';
      });
  });
}

renderAllFaces();
updateRoomPlate();
initThemeAndRoom();
initConversation();
initVoiceCall();
initWatch();
initThreshold();
initInstall();
