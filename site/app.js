const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const initEyeTracking = () => {
  if (reducedMotion) return;
  const eyeGroups = Array.from(document.querySelectorAll('.blob-eyes'));
  if (!eyeGroups.length) return;
  window.addEventListener(
    'pointermove',
    (event) => {
      for (const group of eyeGroups) {
        const rect = group.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = Math.max(-1, Math.min(1, (event.clientX - cx) / 260));
        const dy = Math.max(-1, Math.min(1, (event.clientY - cy) / 260));
        group.style.transform = `translate(${(dx * 2.6).toFixed(2)}px, ${(dy * 2).toFixed(2)}px)`;
      }
    },
    { passive: true },
  );
};

const initStudioToggle = () => {
  const buttons = Array.from(document.querySelectorAll('[data-studio-theme]'));
  const dayImg = document.getElementById('studio-day');
  const nightImg = document.getElementById('studio-night');
  if (!dayImg || !nightImg) return;
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-studio-theme');
      for (const b of buttons) {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      dayImg.classList.toggle('hidden', mode === 'night');
      nightImg.classList.toggle('hidden', mode !== 'night');
    });
  }
};

const initReadAlongDemo = () => {
  const container = document.getElementById('call-transcript');
  const timerEl = document.getElementById('call-timer');
  const waveform = document.getElementById('call-waveform');
  const muteBtn = document.getElementById('call-mute-btn');
  const transcriptBtn = document.getElementById('call-transcript-btn');
  const replayBtn = document.getElementById('call-replay-btn');
  if (!container || !timerEl || !waveform) return;

  const script = [
    { speaker: 'You', text: 'Hey Pip, did our Edinburgh train time change?' },
    {
      speaker: 'Pip',
      text: 'Yes — your LNER ticket moved 40 minutes earlier to 16:10 from King’s Cross. Your calendar still says 16:50.',
    },
    { speaker: 'You', text: 'Update my calendar and draft a note to Jo.' },
    {
      speaker: 'Pip',
      text: 'Calendar moved to 16:10. I drafted an email to Jo suggesting 15:45 under the clock — waiting on your tap to send.',
    },
  ];

  let muted = false;
  let showTranscript = true;
  let elapsed = 42;
  let runToken = 0;

  const formatTime = (s) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  window.setInterval(() => {
    if (!muted) elapsed += 1;
    timerEl.textContent = formatTime(elapsed);
  }, 1000);

  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

  const playScript = async () => {
    const token = ++runToken;
    container.innerHTML = '';
    for (const turn of script) {
      if (token !== runToken) return;
      const line = document.createElement('div');
      line.className = 'tr-line';
      const who = document.createElement('div');
      who.className = 'tr-speaker';
      who.textContent = turn.speaker;
      const dot = document.createElement('span');
      dot.className = 'tr-streaming-dot';
      who.appendChild(dot);
      const body = document.createElement('div');
      body.className = 'tr-text';
      line.append(who, body);
      container.appendChild(line);

      const words = turn.text.split(' ');
      if (reducedMotion) {
        body.textContent = turn.text;
      } else {
        let shown = '';
        for (const word of words) {
          if (token !== runToken) return;
          shown = shown ? `${shown} ${word}` : word;
          body.textContent = shown;
          container.scrollTop = container.scrollHeight;
          await sleep(turn.speaker === 'You' ? 95 : 75);
        }
      }
      dot.remove();
      await sleep(750);
    }
    await sleep(4500);
    if (token === runToken) void playScript();
  };

  muteBtn?.addEventListener('click', () => {
    muted = !muted;
    muteBtn.classList.toggle('active', muted);
    waveform.classList.toggle('paused', muted);
    muteBtn.setAttribute('aria-pressed', String(muted));
  });

  transcriptBtn?.addEventListener('click', () => {
    showTranscript = !showTranscript;
    transcriptBtn.classList.toggle('active', showTranscript);
    container.classList.toggle('hidden-panel', !showTranscript);
    transcriptBtn.setAttribute('aria-pressed', String(showTranscript));
  });

  replayBtn?.addEventListener('click', () => {
    elapsed = 0;
    timerEl.textContent = '00:00';
    muted = false;
    muteBtn?.classList.remove('active');
    waveform.classList.remove('paused');
    void playScript();
  });

  void playScript();
};

const initWatchDemo = () => {
  const chips = Array.from(document.querySelectorAll('[data-watch-bot]'));
  const chat = document.getElementById('watch-chat');
  const talkBtn = document.getElementById('watch-talk-btn');
  const talkLabel = document.getElementById('watch-talk-label');
  if (!chat || !talkBtn || !talkLabel) return;

  const bots = {
    pip: {
      name: 'Pip',
      prompt: 'Check if my 3pm moved.',
      reply: 'Still 15:00 with Sam. Added a 10-minute walk buffer.',
    },
    scout: {
      name: 'Scout',
      prompt: 'Which platform for Edinburgh?',
      reply: 'Platform 4 at King’s Cross. Train leaves at 16:10.',
    },
    basil: {
      name: 'Basil',
      prompt: 'What’s quick for dinner tonight?',
      reply: 'Lemon chicken & roast veg — 25 mins, everything is in the fridge.',
    },
  };

  let current = 'pip';
  let busy = false;

  const renderIdle = (key) => {
    const bot = bots[key];
    talkLabel.textContent = `Talk to ${bot.name}`;
    chat.innerHTML = `<div class="watch-bubble bot">${bot.reply}</div>`;
  };

  for (const chip of chips) {
    chip.addEventListener('click', () => {
      if (busy) return;
      current = chip.getAttribute('data-watch-bot') || 'pip';
      for (const c of chips) c.classList.toggle('selected', c === chip);
      renderIdle(current);
    });
  }

  talkBtn.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    talkBtn.disabled = true;
    const bot = bots[current];
    talkLabel.textContent = 'Listening…';
    chat.innerHTML = `<div class="watch-bubble user">“${bot.prompt}”</div>`;
    window.setTimeout(() => {
      talkLabel.textContent = `${bot.name} is thinking…`;
      window.setTimeout(() => {
        chat.innerHTML =
          `<div class="watch-bubble user">${bot.prompt}</div>` +
          `<div class="watch-bubble bot">${bot.reply}</div>`;
        talkLabel.textContent = `Speaking reply…`;
        window.setTimeout(() => {
          talkLabel.textContent = `Talk to ${bot.name}`;
          talkBtn.disabled = false;
          busy = false;
        }, 1200);
      }, 650);
    }, 550);
  });

  renderIdle(current);
};

const initApprovalDemo = () => {
  const sendBtn = document.getElementById('approval-send');
  const denyBtn = document.getElementById('approval-deny');
  const resetBtn = document.getElementById('approval-reset');
  const statusEl = document.getElementById('approval-status');
  const statusText = document.getElementById('approval-status-text');
  if (!sendBtn || !denyBtn || !statusEl || !statusText) return;

  const setResult = (message, denied) => {
    statusText.textContent = message;
    statusEl.classList.add('visible');
    statusEl.classList.toggle('denied', denied);
  };

  sendBtn.addEventListener('click', () =>
    setResult('Sent to jo@example.com — logged in Activity.', false),
  );
  denyBtn.addEventListener('click', () => setResult('Cancelled — nothing left your room.', true));
  resetBtn?.addEventListener('click', () => {
    statusEl.classList.remove('visible', 'denied');
  });
};

const initInstallTabs = () => {
  const tabs = Array.from(document.querySelectorAll('[data-install-tab]'));
  const codeEl = document.getElementById('install-code');
  const hintEl = document.getElementById('install-hint');
  const copyBtn = document.getElementById('install-copy');
  if (!codeEl || !hintEl || !copyBtn) return;

  const modes = {
    curl: {
      raw: 'curl -fsSL https://raw.githubusercontent.com/bhekanik/botroom/main/bootstrap.sh | bash',
      html: '<span class="prompt">$ </span>curl -fsSL https://raw.githubusercontent.com/bhekanik/botroom/main/bootstrap.sh | bash',
      hint: 'Guided setup for a Linux VPS, home VM, or Docker Compose — configures Caddy HTTPS or Tailscale automatically.',
    },
    docker: {
      raw: 'git clone https://github.com/bhekanik/botroom.git\ncd botroom\nbash configure.sh --docker',
      html:
        '<span class="prompt">$ </span>git clone https://github.com/bhekanik/botroom.git\n' +
        '<span class="prompt">$ </span>cd botroom\n' +
        '<span class="prompt">$ </span>bash configure.sh --docker',
      hint: 'Runs Botroom + optional automatic HTTPS Caddy in Docker Compose with persistent SQLite volumes.',
    },
    local: {
      raw: 'git clone https://github.com/bhekanik/botroom.git\ncd botroom\nnpm install && npm --prefix web install\nnode scripts/setup.ts && npm start',
      html:
        '<span class="prompt">$ </span>git clone https://github.com/bhekanik/botroom.git\n' +
        '<span class="prompt">$ </span>cd botroom\n' +
        '<span class="prompt">$ </span>npm install && npm --prefix web install\n' +
        '<span class="prompt">$ </span>node scripts/setup.ts && npm start',
      hint: 'Needs Node.js 24+. Opens locally on http://localhost:4310.',
    },
  };

  let active = 'curl';

  const select = (key) => {
    active = key;
    for (const tab of tabs) {
      const isCurrent = tab.getAttribute('data-install-tab') === key;
      tab.classList.toggle('active', isCurrent);
      tab.setAttribute('aria-selected', String(isCurrent));
    }
    codeEl.innerHTML = modes[key].html;
    hintEl.textContent = modes[key].hint;
    copyBtn.textContent = 'Copy';
  };

  for (const tab of tabs) {
    tab.addEventListener('click', () => select(tab.getAttribute('data-install-tab') || 'curl'));
  }

  copyBtn.addEventListener('click', () => {
    navigator.clipboard
      .writeText(modes[active].raw)
      .then(() => {
        copyBtn.textContent = 'Copied!';
        window.setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1800);
      })
      .catch(() => {
        copyBtn.textContent = 'Select & copy';
      });
  });

  select('curl');
};

initEyeTracking();
initStudioToggle();
initReadAlongDemo();
initWatchDemo();
initApprovalDemo();
initInstallTabs();
