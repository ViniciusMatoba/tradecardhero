"""Publica o jogo na branch gh-pages: python tools/publicar.py

Vai só o que está em web/ no último commit, sem testes e sem o servidor de desenvolvimento.
A ROM, o save e o texto japonês não entram; o script para se encontrar algum deles.
"""
import json
import os
import re
import subprocess
import tempfile

FORA = ('tests/', 'serve.mjs')
PROIBIDO = re.compile(r'\.(gbc|gb|cgb|sgb|sav|srm|ram|rtc|state|zip|npz|bin)$', re.I)
JAPONES = re.compile('[぀-ヿ一-鿿ｦ-ﾟ]')


def git(*args, env=None, texto=True, entrada=None):
    r = subprocess.run(['git', *args], check=True, capture_output=True, env=env, input=entrada)
    return r.stdout.decode('utf-8').strip() if texto else r.stdout


def main():
    os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    if git('status', '--porcelain', 'web'):
        raise SystemExit('Há mudanças em web/ sem commit. Faça o commit antes de publicar.')

    with tempfile.TemporaryDirectory() as tmp:
        env = {**os.environ, 'GIT_INDEX_FILE': os.path.join(tmp, 'index')}
        git('read-tree', 'HEAD:web', env=env)
        arquivos = git('ls-files', env=env).splitlines()
        fora = [a for a in arquivos if a.startswith(FORA)]
        if fora:
            git('update-index', '--force-remove', '--', *fora, env=env)

        for a in git('ls-files', env=env).splitlines():
            if PROIBIDO.search(a):
                raise SystemExit(f'Arquivo proibido: {a}')
            if not a.endswith('.png') and JAPONES.search(git('show', f'HEAD:web/{a}')):
                raise SystemExit(f'Texto japonês em: web/{a}')

        # carimba a versão no service worker: é o que faz os aparelhos se atualizarem sozinhos
        versao = git('rev-parse', '--short=10', 'HEAD:web')
        lista = [f'./{a}' for a in git('ls-files', env=env).splitlines() if a != 'sw.js']
        sw = git('show', 'HEAD:web/sw.js', texto=False).decode('utf-8')
        for antes, depois in (("const VERSION = 'dev';", f"const VERSION = '{versao}';"),
                              ('const ARQUIVOS = [];', f'const ARQUIVOS = {json.dumps(lista)};')):
            if sw.count(antes) != 1:
                raise SystemExit(f'sw.js sem a linha: {antes}')
            sw = sw.replace(antes, depois)
        carimbado = git('hash-object', '-w', '--stdin', entrada=sw.encode('utf-8'))
        git('update-index', '--cacheinfo', f'100644,{carimbado},sw.js', env=env)

        vazio = git('hash-object', '-w', '-t', 'blob', os.devnull)
        git('update-index', '--add', '--cacheinfo', f'100644,{vazio},.nojekyll', env=env)
        arvore = git('write-tree', env=env)

    pai = []
    if git('ls-remote', 'origin', 'refs/heads/gh-pages'):
        git('fetch', '-q', 'origin', 'gh-pages')
        pai = ['-p', git('rev-parse', 'FETCH_HEAD')]
        if git('rev-parse', 'FETCH_HEAD^{tree}') == arvore:
            print('Nada mudou desde a última publicação.')
            return
    mensagem = f"Publica {git('rev-parse', '--short', 'HEAD')}\n\nCo-Authored-By: Claude Code <noreply@anthropic.com>"
    commit = git('commit-tree', arvore, *pai, '-m', mensagem)
    git('push', '-q', 'origin', f'{commit}:refs/heads/gh-pages')
    print('Enviado para gh-pages. O site atualiza em um ou dois minutos.')


if __name__ == '__main__':
    main()
