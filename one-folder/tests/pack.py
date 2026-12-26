# Builds the download: python tests/pack.py
import zipfile, pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent; ver = re.search(r"'version' => '([\d.]+)'", (root / 'selfheal/src/brand.php').read_text()).group(1)
out = root / 'dist'; out.mkdir(exist_ok=True); z = out / f'self-healing-site-{ver}.zip'
files = sorted(p for p in (root / 'selfheal').rglob('*') if p.is_file() and p.name not in ('place.php', 'setup-code.php') and not any(x.startswith('selfheal-data') for x in p.parts)) + [root / f for f in ('README.md', 'SECURITY.md', 'CHANGELOG.md', 'LICENSE')]
with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as f:
    for p in files:
        i = zipfile.ZipInfo(p.relative_to(root).as_posix(), (2026, 12, 25, 0, 0, 0)); i.external_attr = 0o644 << 16; i.create_system = 3; i.compress_type = zipfile.ZIP_DEFLATED; f.writestr(i, p.read_bytes())
print(z, len(files), 'files', z.stat().st_size, 'bytes')
