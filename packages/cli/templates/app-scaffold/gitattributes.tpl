# Checked out with LF on every machine. Git on Windows converts text
# files to CRLF by default; drizzle-kit records a migration by the hash
# of its bytes, so a CRLF checkout would not know the migrations a
# deploy applied.
* text=auto eol=lf
