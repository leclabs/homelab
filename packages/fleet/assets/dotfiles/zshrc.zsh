# leclabs interactive shell. Load order matters: completion, then fzf, then
# fzf-tab (so it owns TAB), then the prompt and tool hooks, then atuin (so it
# owns Ctrl-R and Up), and syntax highlighting last because it wraps every
# widget defined before it.

autoload -Uz compinit && compinit

source <(fzf --zsh)

zsh_plugins="$HOME/.local/share/zsh/plugins"
source "$zsh_plugins/fzf-tab/fzf-tab.plugin.zsh"
source "$zsh_plugins/zsh-autosuggestions/zsh-autosuggestions.zsh"

# starship's custom.device module runs in a child shell and reads $HOST.
export HOST
eval "$(starship init zsh)"
eval "$(zoxide init zsh)"

eval "$(atuin init zsh)"
# Newer atuin releases bind `?` at an empty prompt to a hosted service; keep it
# a plain character on every host whatever atuin version the OS ships.
bindkey '?' self-insert

HISTFILE="$HOME/.zsh_history"
HISTSIZE=100000
SAVEHIST=100000
setopt SHARE_HISTORY HIST_IGNORE_DUPS HIST_REDUCE_BLANKS EXTENDED_HISTORY

alias ll='eza --group-directories-first --icons=auto -lah'
alias la='eza --group-directories-first --icons=auto -a'
alias lt='eza --group-directories-first --icons=auto --tree'

export EDITOR=nvim VISUAL=nvim

source "$zsh_plugins/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh"
