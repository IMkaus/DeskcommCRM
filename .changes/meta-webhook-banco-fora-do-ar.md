---
impacto: nada_mudou
secao: corrigido
titulo: Com o banco fora do ar, o webhook da Meta responde indisponível em vez de "conexão não existe"
---
Quando o banco de dados estava reiniciando, o aviso que a Meta mandava recebia a resposta de que a conexão não existia, e nada ficava registrado. Agora a resposta diz que o serviço está indisponível e a falha vai para o log, para quem administra a instalação achar a causa.
