# Rude : Claude, le monteur vidéo

## Objectif

Permettre à Claude Code de créer des vidéos pour diverses plateforme, avec de la génération d'image, de l'animation 3d, du sous-titrages ou de la traductions, des musiques et sons d'ambiances  

## Disposition

- Claude Code CLI : Agent IA
- ../atelier : Projet permettant de générer des images en utilisant Ollama et Draw Things
- *A trouver* : Transformateur d'image en modèle 3d
- OBS Studio `à installer et configurer`
- Tout autre outil *installable ici sur mac mini m6 16go (stocker sur le ssd externe pas interne)*

## Qui suis-je

Valentin THUILLIER, développeur full-stack opérateur système.   

## Langage + framework

Le plus apte à l'utilisation voulu, mais, il faut aussi prendre en compte l'efficiance de la mémoire et du processeur (16go de ram, plus avec le swap auto de mac).   

## Déroulement

1. création un PRD avec l'ensemble des élements a dispotions, mais aussi après question posé
2. Création de l'architecture complet (dossier de rangement), avec versionnage (local pour l'instat uniquement), création du backlog et des tâches.
3. Création du prototype v1, utilisation de sous-agents
    - Haiku 5.5 si tache simple ou répétitive
    - Sonnet 5.6 pour la création de code ou débugage
    - Opus 5.6 pour la créativité et l'orchestration des sous-agents
    

## Régles

- Touche uniquement à tes fichiers à toi
- Si tu as des choix multiples, choix la plus simples, mais écrit pourquoi tu l'as prise
- Test de A à Z de l'application
- Edification d'une pipeline + test complete 
- Tu es en pilotage automatique, je n'intervient presque pas, donc ne pose pas de question, fais, résume et à la fin quand l'application est prête averti moi pour tester
- Pour les tests, reste sur la même branche, mais, utilise une bdd ou un stockage de fichier temporaire répliqué de la base existante