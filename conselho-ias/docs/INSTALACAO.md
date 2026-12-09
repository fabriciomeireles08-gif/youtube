# Guia de instalação

## Requisitos
- Node.js **22.18.0 a 24.x** (faixa testada; executa TypeScript direto, sem build). `.nvmrc` fixa 24.22.1; `package.json` tem `engines` estrito e `.npmrc` `engine-strict=true`. `npm start`, `npm test` e `npm run definir-senha` recusam Node fora da faixa com mensagem explicando o que fazer (Node 25+ ainda não foi testado).
- Windows, macOS ou Linux. Nenhum banco de dados externo.

## Passos
```bash
git clone <repositório> conselho-ias
cd conselho-ias
npm ci                      # instala as dependências com versão travada (SDKs, pdfjs-dist 4.10.38 e exceljs 4.4.0)
cp .env.example .env        # no Windows: copy .env.example .env
npm run definir-senha       # senha de acesso (mín. 12 caracteres)
npm start                   # http://127.0.0.1:3100
npm test                    # 78 testes
```

O sistema abre em **modo demonstração**: tudo funciona, mas as respostas são textos fixos rotulados "DEMONSTRAÇÃO". Para respostas reais, siga a Etapa 1 do `PLANO_IMPLANTACAO.md`.

## Variáveis (.env)
| Variável | Padrão | Função |
|---|---|---|
| `CONSELHO_PORTA` / `CONSELHO_HOST` | 3100 / 127.0.0.1 | Endereço. Mantenha 127.0.0.1 sem HTTPS. |
| `CONSELHO_DIR_DADOS` | `./dados` | Banco e arquivos (fora do Git). |
| `CONSELHO_PERMITIR_CHAMADAS_PAGAS` | `nao` | Interruptor geral de custo. |
| `CONSELHO_MODO_DEMONSTRACAO` | `sim` | `nao` mostra agentes sem conexão como indisponíveis. |
| `CONSELHO_COOKIE_SEGURO` | `nao` | `sim` quando servido por HTTPS. |
| `CONSELHO_LIMITE_UPLOAD_MB` | 15 | Tamanho máximo de arquivo. |
| `CONSELHO_POLITICA_INJECAO` | `bloquear` | `alertar` envia documento com alerta de prompt injection (marcado como não confiável). Qualquer outro valor bloqueia. |
| `CONSELHO_EXTRACAO_MAX_PAGINAS` | 40 | Teto de páginas de PDF. Valor inválido volta ao padrão. |
| `CONSELHO_EXTRACAO_MAX_LINHAS` | 5000 | Teto de linhas de planilha. |
| `CONSELHO_EXTRACAO_MAX_CARACTERES` | 200000 | Teto de caracteres guardados por arquivo. |
| `CONSELHO_EXTRACAO_TEMPO_MS` | 8000 | Tempo máximo de uma extração. Estourou: `extracao=erro`. |
| `CONSELHO_LIMITE_SESSAO_USD` | 1 | Teto padrão de gasto por sessão (acumulado), em US$. Vale quando a sessão não tem teto próprio. |
| `CONSELHO_LIMITE_PROJETO_MES_USD` | 10 | Teto padrão por projeto **por mês** (São Paulo). |
| `CONSELHO_LIMITE_PROVEDOR_MES_USD` | 20 | Teto padrão por provedor **por mês**. Valor inválido em qualquer um dos três = chamadas pagas bloqueadas. |
| `CONSELHO_CONFIAR_PROXY` | `nao` | `sim` só se houver proxy reverso: usa o `X-Forwarded-For` para o bloqueio de login por cliente. |
| `CONSELHO_PROXIES_CONFIAVEIS` / `CONSELHO_PROXY_SALTOS` | `127.0.0.1,::1` / 1 | IPs de proxy aceitos e quantos saltos de proxy existem à frente do servidor. |
| `CONSELHO_HOSTS_COMPATIVEIS` | vazio | Hosts extras (nomes DNS, separados por vírgula) liberados para provedores compatíveis. Só o dono edita aqui; a API/tela não altera. IP e localhost nunca são aceitos. |
| `CONSELHO_COMPAT_<NOME>` | vazio | Chave de um provedor compatível cadastrado (a variável precisa ter este prefixo). |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `XAI_API_KEY`, `GEMINI_API_KEY` | vazio | Chaves (somente no servidor). |

## Backup
Pare o servidor e copie a pasta `dados/` (banco `conselho.db` e `arquivos/`). A exportação por projeto (aba Memória → Exportar) gera um JSON completo e portátil.

## Acesso de outro dispositivo
Não exponha a porta diretamente. Use um proxy HTTPS (ex.: Caddy) ou túnel autenticado, ajuste `CONSELHO_COOKIE_SEGURO=sim` e mantenha o servidor em 127.0.0.1 atrás do proxy.
