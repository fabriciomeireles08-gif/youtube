# Guia de instalação

## Requisitos
- Node.js **22.18 ou superior** (executa TypeScript direto, sem build). Verifique com `node --version`.
- Windows, macOS ou Linux. Nenhum banco de dados externo.

## Passos
```bash
git clone <repositório> conselho-ias
cd conselho-ias
npm ci                      # instala as 3 dependências (versões travadas)
cp .env.example .env        # no Windows: copy .env.example .env
npm run definir-senha       # senha de acesso (mín. 12 caracteres)
npm start                   # http://127.0.0.1:3100
npm test                    # 26 testes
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
| `CONSELHO_HOSTS_COMPATIVEIS` | vazio | Hosts extras (nomes DNS, separados por vírgula) liberados para provedores compatíveis. Só o dono edita aqui; a API/tela não altera. IP e localhost nunca são aceitos. |
| `CONSELHO_COMPAT_<NOME>` | vazio | Chave de um provedor compatível cadastrado (a variável precisa ter este prefixo). |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `XAI_API_KEY`, `GEMINI_API_KEY` | vazio | Chaves (somente no servidor). |

## Backup
Pare o servidor e copie a pasta `dados/` (banco `conselho.db` e `arquivos/`). A exportação por projeto (aba Memória → Exportar) gera um JSON completo e portátil.

## Acesso de outro dispositivo
Não exponha a porta diretamente. Use um proxy HTTPS (ex.: Caddy) ou túnel autenticado, ajuste `CONSELHO_COOKIE_SEGURO=sim` e mantenha o servidor em 127.0.0.1 atrás do proxy.
