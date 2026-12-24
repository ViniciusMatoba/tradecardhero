# Regras da tradução em lotes

1. Leia `text/glossario.md` (nomes e termos obrigatórios) e um trecho de `text/pt/10_abertura.txt` e
   `text/pt/61_tutorial.txt` para pegar o tom.
2. Seu lote é `out/lotes/<LOTE>.txt`: blocos `### BB:AAAA` seguidos do japonês da caixa, em ordem da ROM.
   Caixas vizinhas costumam ser a mesma conversa. Nos textos, `-` entre katakana é o traço de vogal longa.
3. Escreva em `text/pt/<LOTE>_parte1.txt`, `_parte2.txt`, ... (cerca de 150 caixas por arquivo), uma caixa
   por linha: `BB:AAAA texto` ou `BB:AAAA [Nome] texto`. Sem japonês nos arquivos.
4. `[Nome]` só quando a 1ª linha do japonês é o nome de quem fala (então ele não entra no texto). `『` marca
   narração ou fala sem nome: não precisa de aspas.
5. Cada caixa cabe em 4 linhas de 28 colunas (prefira 3). A quebra é automática; `/` força quebra. Se não
   couber, encurte sem perder o sentido.
6. Escolhas (sim/não etc.): a última linha do japonês tem as opções; mantenha-as na última linha, assim:
   `16:567B E aí, o que vai ser?//     Sim          Não` (espaços antes de cada opção são preservados).
7. `{P}` é o nome do jogador (um menino); `{A} {B} {C}` são textos inseridos pelo jogo. Mantenha-os.
8. Português do Brasil falado e natural, para todas as idades, com o jeito de cada personagem. Não invente
   informação; se o japonês estiver cortado ou estranho, traduza o que dá e anote o endereço no relatório.
9. Caixa que não é texto (lixo de extração): copie o endereço com o texto `...`.
10. Ao terminar, rode `python -X utf8 tools/lotes.py conferir <LOTE>` até dar 0 problemas (avisos de `{P}`
    intencionais podem ficar). Não rode `build_pt.py` nem edite arquivos de outros lotes, o glossário ou o
    código.
11. Relatório curto (até 10 linhas): quantas caixas, endereços duvidosos, nomes próprios novos que você
    romanizou (japonês = escolha) e, no lote de batalha, os nomes de oponentes que identificou.
