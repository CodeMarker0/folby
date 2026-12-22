# Guia de escrita

Este caderno é seu. Escreva nos exemplos ou abra um documento com `Ctrl + N`. No Mac, use ⌘ no lugar de Ctrl na maioria dos atalhos. Para a abertura rápida, use `⌃Q`. Para localizar e substituir, use `⌥⌘F`.

## Comece com uma frase

Clique em **algumas palavras em negrito** para ver os asteriscos do Markdown. No início de uma linha, digite `#` e um espaço para criar um título. Pressione `Ctrl + /` para alternar entre o texto formatado e o código-fonte.

Digite `/` em uma linha vazia para inserir uma tabela, uma fórmula ou um diagrama. Para criar uma tabela diretamente na visualização formatada, digite `| Lugar | Anotações |` em uma nova linha e pressione Enter. Use Tab para passar à próxima célula.

Nos blocos de código, escolha a linguagem no cabeçalho. A numeração começa em 1 em cada bloco. Pressione `Ctrl + Enter` para continuar escrevendo logo abaixo.

## Prepare seu espaço

- [ ] Abra uma pasta com `Ctrl + Shift + O`.
- [ ] Salve o documento com `Ctrl + S` e cole uma captura de tela.
- [ ] Em **Configurações**, escolha a fonte e a largura do texto.

Na **Estrutura**, clique em um título para ir à seção. Clique com o botão direito para copiar ou mover a seção com todos os subtítulos.

## Encontre um trecho

Use `Ctrl + P` (⌘P no Mac) para imprimir. Use `Ctrl + Q` para abrir um arquivo ou `Ctrl + Shift + F` para buscar nos documentos salvos na pasta. Para procurar uma ação pelo nome, abra a **Paleta de comandos** com `Ctrl + Shift + P`.

## Da primeira ideia à publicação

```mermaid
flowchart LR
  A[Anotações] --> B[Primeiro rascunho]
  B --> C[Revisão]
  C --> D[Publicação]
```

Clique no diagrama para editar o código e pressione Esc para voltar à prévia. Para compartilhar uma cópia de leitura, escolha **Exportar HTML**. No Windows, você também pode escolher **Exportar PDF**. Nos demais sistemas, procure a opção de salvar em PDF na janela de impressão.

## Envie o rascunho com as imagens

Abra **Amanhecer no lago** e pressione `Ctrl + Shift + J`. A **Verificação prévia** aponta imagens ausentes e links para títulos que já não existem. Escolha **Criar ZIP com imagens** e confira a lista antes de salvar.

O ZIP contém uma cópia do texto e as imagens locais que o Folby consegue ler. Imagens remotas, outros documentos e arquivos ausentes mantêm os links originais. Para testar a cópia, extraia o ZIP em outra pasta e abra `article.md`.

## Escolha quando compartilhar suas imagens

As imagens que você cola em um documento salvo ficam na pasta `assets`, ao lado do arquivo. Clique com o botão direito em uma imagem para ampliá-la, copiar o endereço ou enviá-la ao serviço configurado. O serviço recebe a imagem original, que pode conter dados de localização.

Ao carregar imagens remotas por HTTPS, o servidor pode ver seu endereço IP. Para evitar o carregamento automático, desative **Carregar imagens remotas automaticamente** em **Configurações → Imagem**.

## Recupere só um parágrafo

Altere dois parágrafos de um documento salvo e salve novamente. Abra **Mais ações → Histórico de versões** e escolha a versão anterior. Clique em **Comparar**, marque a alteração que deseja recuperar e escolha **Restaurar seleção**. O outro parágrafo manterá suas alterações.

Salve quando quiser ou pressione `Ctrl + Z` para desfazer a restauração. Os rascunhos e até 40 versões por documento ficam neste dispositivo sem criptografia.
