'use strict';

// Server login (AuthMe and similar). The password is never written to the log.
class Auth {
  constructor(bot, password, log) {
    Object.assign(this, { bot, password, log });
    this.last = 0;
    this.single = false; // set when the server says /register takes one password
    this.timers = [];
    this.sent = [];
  }

  send(command) {
    const args = command === 'register' && !this.single ? `${this.password} ${this.password}` : this.password;
    this.last = Date.now();
    this.bot.chat(`/${command} ${args}`);
    this.sent.push(`/${command}`);
    this.log.info(`Mengirim /${command}.`);
  }

  // skip is true when the server already took the password through a dialog.
  onJoin(skip = false) {
    if (skip) return this.log.info('Login lewat dialog, perintah /register dan /login dilewati.');
    if (!this.password) return this.log.info('AUTH_PASSWORD kosong, login dilewati.');
    this.timers = [setTimeout(() => this.send('register'), 1500), setTimeout(() => this.send('login'), 3500)];
  }

  // Only system lines are passed in, so another player cannot trigger this.
  onLine(line) {
    if (!this.password) return;
    // Already in (for example a restored session): the pending commands are not needed.
    if (/^(?!.*\b(not|belum|please|silakan)\b).*(successful login|successfully logged[- ]?in|logged-in due to session|session restored|login berhasil|berhasil login)/i.test(line)) {
      this.stop();
      return;
    }
    const usage = line.match(/(?:usage|penggunaan|gunakan)\s*:?\s*\/register\s+(.*)$/i);
    if (usage) {
      const args = usage[1].match(/<[^>]*>|\[[^\]]*\]|\S+/g) ?? [];
      if (args.length === 1 && !this.single) {
        this.single = true;
        this.send('register');
      }
      return;
    }
    if (Date.now() - this.last < 5000) return;
    if (line.includes('/register')) this.send('register');
    else if (line.includes('/login')) this.send('login');
  }

  stop() { this.timers.forEach(clearTimeout); }
}

module.exports = { Auth };
