import { readFileSync, writeFileSync } from 'node:fs';
import { NtExecutable, NtExecutableResource } from 'pe-library';
import { Data, Resource } from 'resedit';

const [executablePath, iconPath] = process.argv.slice(2);
const executable = NtExecutable.from(readFileSync(executablePath));
const resources = NtExecutableResource.from(executable);
const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
const icons = Data.IconFile.from(readFileSync(iconPath)).icons.map(item => item.data);
if (!groups.length || !icons.length) throw new Error('Missing executable icon resource or replacement artwork.');

for (const {id, lang} of groups) {
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, id, lang, icons);
}
resources.outputResource(executable);
writeFileSync(executablePath, Buffer.from(executable.generate()));
