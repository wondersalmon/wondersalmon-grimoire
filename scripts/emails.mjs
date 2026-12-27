// Не даёт настоящей почте попасть в репозиторий.
//   node scripts/emails.mjs commit   следующий коммит: от чьего имени и что в нём
//   node scripts/emails.mjs          все коммиты с их содержимым и все метки
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** Адреса, за которыми нет ящика человека. Адресом support подписывается Dependabot. */
const isMasked = (email) =>
  /@users\.noreply\.github\.com$|^noreply@(github|anthropic)\.com$|^support@github\.com$|@example\.(com|org)$|^git@/i.test(
    email,
  );

export const findEmails = (text) =>
  (text.match(/[\w.+-]+@[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}\b/gi) ?? []).filter(
    (it) => !isMasked(it),
  );

/** В журнале CI адрес тоже виден, поэтому целиком не печатаем. */
export const hide = (email) => email.replace(/^(.).*@.*$/, '$1…@…');

function checkIdentity() {
  return ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].flatMap((name) =>
    findEmails(git('var', name)).map((email) => `${name}: ${hide(email)}`),
  );
}

function checkHistory() {
  const commits = git('log', '--all', '--format=%H%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B%x1e').split(
    '\x1e',
  );
  const tags = git(
    'for-each-ref',
    'refs/tags',
    '--format=%(refname:short)%1f%(taggername)%1f%(taggeremail)%1f%(contents)%1e',
  ).split('\x1e');
  return [...commits, ...tags].flatMap((record) => {
    const [name, ...fields] = record.trim().split('\x1f');
    return findEmails(fields.join('\n')).map((email) => `${name.slice(0, 12)}: ${hide(email)}`);
  });
}

/** В package-lock.json бывают адреса авторов чужих пакетов. */
const PATCH = ['-p', '--text', '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv'];
const FILES = ['--', '.', ':(exclude)package-lock.json'];

/** Почта в добавленных строках, вместе с путями файлов. */
export const findInPatch = (patch, name) => {
  // Файл в UTF-16, например из `>` старой PowerShell, git отдаёт с нулями между буквами.
  const added = patch
    .replaceAll('\0', '')
    .split('\n')
    .flatMap((line) => (line.startsWith('+') ? [line.slice(1)] : []));
  return findEmails(added.join('\n')).map((email) => `${name}: ${hide(email)}`);
};

/** Содержимое всей истории: удалённое следующим коммитом тоже видно на GitHub. */
function checkContents() {
  return git('log', '--all', '--diff-merges=first-parent', '--format=%x1e%H', ...PATCH, ...FILES)
    .split('\x1e')
    .flatMap((record) => findInPatch(record, record.slice(0, 12)));
}

function checkStaged() {
  return findInPatch(git('diff', '--cached', ...PATCH, ...FILES), 'в коммит');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.chdir(git('rev-parse', '--show-toplevel').trim());
  const isCommit = process.argv[2] === 'commit';
  const found = [
    ...new Set(
      isCommit
        ? [...checkIdentity(), ...checkStaged()]
        : [...checkHistory(), ...checkContents(), ...checkStaged()],
    ),
  ];
  if (found.length > 0) {
    console.error(`Настоящая почта вместо скрытой:\n${found.join('\n')}`);
    console.error('Удалить адрес новым коммитом мало: он останется в истории.');
    console.error(
      'Скрытый адрес: https://github.com/settings/emails, затем git config user.email <адрес>',
    );
    process.exitCode = 1;
  } else if (!isCommit) console.log('Почты в коммитах, их содержимом и метках нет');
}
