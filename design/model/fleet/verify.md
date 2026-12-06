# verify

Checks the host it runs on against the baseline, writing nothing: fails where the host differs from it, and warns, still passing, of another copy of a declared command behind it on PATH or of shell setup outside mise's managed blocks. A copy from what a declared package depends on, directly or through other packages, is the baseline's own and draws no warning

## Examples

### a declared package's dependency draws no warning

Given a host matching the baseline, where a package that a declared package depends on provides a command a declared tool also provides
When verify runs
Then it passes with no warning

### a copy the baseline did not bring draws a warning

Given a host matching the baseline, where a package that no declared package depends on provides a command a declared tool also provides
When verify runs
Then it passes, warning of that copy by its path
